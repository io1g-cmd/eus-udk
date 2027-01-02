// core/ui.js — ask channel, declarative settings, ordered row lists.
(function __lt_core_ui(){
  const STYLE_ID = "lt-ui-style";
  const t = (en, hant, hans) => (window.LT && LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
  let seq = 0;
  const queue = [];

  function ensureStyle() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = `
      .lt-ui-mask{position:fixed;inset:0;background:rgba(28,31,36,.4);z-index:2147483200;display:flex;align-items:center;justify-content:center;font:14px var(--lt-font,system-ui,sans-serif)}
      .lt-ui-box{background:var(--lt-surface,#fff);color:var(--lt-text,#1c1f24);border:1px solid var(--lt-border,#dadce0);border-radius:12px;padding:18px;min-width:280px;max-width:min(520px,94vw);max-height:min(80vh,640px);display:flex;flex-direction:column;box-shadow:var(--lt-shadow,0 8px 28px rgba(0,0,0,.14))}
      .lt-ui-box p{margin:0 0 12px;white-space:pre-wrap;line-height:1.45;overflow:auto;max-height:min(42vh,360px);flex:0 1 auto;word-break:break-word}
      .lt-ui-box .meta{display:none}
      .lt-ui-box input,.lt-ui-box select{width:100%;box-sizing:border-box;background:var(--lt-surface-2,#f7f8fa);color:inherit;border:1px solid var(--lt-border,#dadce0);border-radius:8px;padding:9px 10px;margin-bottom:12px;flex:none}
      .lt-ui-box .row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex:none}
      .lt-ui-box button{background:var(--lt-accent,#1a73e8);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;font-weight:600}
      .lt-ui-box button.sec{background:var(--lt-surface-2,#f7f8fa);color:var(--lt-text,#1c1f24);border:1px solid var(--lt-border,#dadce0);font-weight:500}
      .lt-ui-box label.chk{display:flex;gap:8px;align-items:center;margin:0 0 12px;font:13px var(--lt-font,system-ui);color:var(--lt-muted,#5c6570);cursor:pointer}
      .lt-ui-box label.chk input{width:auto;margin:0;flex:none}
      .lt-q-wrap{display:grid;gap:8px;margin-bottom:10px}
      .lt-q{position:relative;display:grid;gap:3px;padding:10px 12px;border:1px solid var(--lt-border,#dadce0);border-radius:12px;background:var(--lt-surface-2,#f7f8fa)}
      .lt-q:focus-within{border-color:var(--lt-accent,#1a73e8)}
      .lt-q>span{font-size:13px;font-weight:600;color:var(--lt-text,#1c1f24)}
      .lt-q>input{width:100%;box-sizing:border-box;border:0!important;background:none!important;padding:4px 0!important;margin:0!important;outline:0;font:inherit;font-size:16px;color:inherit}
      .lt-q>small{font-size:12px;line-height:1.4;color:var(--lt-muted,#5c6570)}
      .lt-q-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;display:grid;place-items:center;border:0!important;background:none!important;color:var(--lt-muted,#5c6570);padding:0!important;cursor:pointer}
      .lt-q-eye svg{width:19px;height:19px}
      .lt-ui-toast{position:fixed;bottom:calc(12px + var(--lt-bar-h,44px));left:50%;transform:translateX(-50%);background:var(--lt-text,#1c1f24);color:#fff;border-radius:8px;padding:10px 16px;z-index:100000;max-width:90vw;white-space:pre-wrap;font:13px var(--lt-font,system-ui);box-shadow:var(--lt-shadow,0 4px 16px rgba(0,0,0,.16))}
      .lt-ui-banner{position:fixed;right:12px;bottom:calc(8px + var(--lt-bar-h,44px));z-index:2147483646;max-width:min(360px,calc(100vw - 24px));padding:12px 14px;border-radius:12px;background:var(--lt-surface,#fff);color:var(--lt-text,#1c1f24);border:1px solid var(--lt-border,#dadce0);box-shadow:0 10px 32px rgba(0,0,0,.22);pointer-events:auto;font:13px var(--lt-font,system-ui,sans-serif)}
      .lt-ui-banner .hd{display:flex;gap:8px;align-items:baseline;margin-bottom:4px}
      .lt-ui-banner .hd b{flex:1;font-size:13px;font-weight:600}
      .lt-ui-banner .st{font-size:11px;color:var(--lt-muted,#5c6570)}
      .lt-ui-banner .bd{color:var(--lt-muted,#5c6570);white-space:pre-wrap;line-height:1.4;margin-bottom:8px;max-height:120px;overflow:auto}
      .lt-ui-banner .acts{display:flex;flex-wrap:wrap;gap:6px}
      .lt-ui-banner .acts button{font-size:11px;margin:0;background:var(--lt-surface,#fff);color:var(--lt-text,#1c1f24);border:1px solid var(--lt-border,#dadce0);border-radius:6px;cursor:pointer;padding:5px 10px;font-weight:500}
      .lt-ui-banner .acts button:hover{border-color:var(--lt-accent,#1a73e8);color:var(--lt-accent,#1a73e8)}
      .lt-ui-banner .acts button.pri{background:var(--lt-accent,#1a73e8);color:#fff;border-color:var(--lt-accent,#1a73e8);font-weight:600}
      .lt-ui-banner .acts button.pri:hover{filter:brightness(1.05)}
      .lt-ui-box button[data-a="ok"]{min-width:72px}
      .lt-ui-set,.lt-ui-rows{font:13px var(--lt-font);color:var(--lt-text)}
      .lt-ui-grp{border-bottom:1px solid var(--lt-border)}
      .lt-ui-grp>summary{cursor:pointer;padding:8px 12px;font-weight:600;font-size:12px;list-style:none;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
      .lt-ui-grp>summary::-webkit-details-marker{display:none}
      .lt-ui-grp>summary::before{content:"▸";color:var(--lt-muted)}
      .lt-ui-grp[open]>summary::before{content:"▾"}
      .lt-ui-grp>summary .lt-ui-why{font-weight:400;color:var(--lt-muted);font-size:11px}
      .lt-ui-note{margin:0;padding:0 12px 6px;font-size:11px;color:var(--lt-muted);line-height:1.45}
      .lt-ui-fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;padding:2px 12px 12px}
      .lt-ui-where{grid-column:1/-1;font:10px var(--lt-mono);color:var(--lt-muted);word-break:break-all}
      .lt-ui-fld{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--lt-muted)}
      .lt-ui-fld.bool{flex-direction:row;align-items:center;gap:6px;flex-wrap:wrap;color:var(--lt-text);font-size:12px}
      .lt-ui-fld.bool .lt-ui-hint{flex:0 0 100%}
      .lt-ui-fld .lt-ui-hint{font-size:10px;color:var(--lt-muted);opacity:.8}
      .lt-ui-fld input,.lt-ui-fld select,.lt-ui-fld textarea{background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:6px;padding:4px 6px;color:var(--lt-text);font:12px var(--lt-font);box-sizing:border-box;width:100%}
      .lt-ui-fld.bool input{width:auto;flex:none}
      .lt-ui-fld textarea{font:11px var(--lt-mono)}
      .lt-ui-fld.span{grid-column:1/-1}
      .lt-ui-save{position:sticky;bottom:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 12px;background:var(--lt-surface-2);border-top:1px solid var(--lt-border)}
      .lt-ui-save button{background:var(--lt-accent);color:#fff;border:0;border-radius:var(--lt-radius);padding:6px 14px;font-weight:600;cursor:pointer}
      .lt-ui-msg{font-size:12px;color:var(--lt-ok)}
      .lt-ui-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;margin:0 0 8px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-surface)}
      .lt-ui-row:hover{border-color:var(--lt-accent)}
      .lt-ui-row-ord{flex:none;display:flex;flex-direction:column;gap:2px}
      .lt-ui-row-ord button{border:0;background:var(--lt-surface-2);color:var(--lt-muted);border-radius:6px;width:28px;height:22px;cursor:pointer;font-size:12px;line-height:1;padding:0}
      .lt-ui-row-ord button:hover:not(:disabled){color:var(--lt-accent);background:var(--lt-accent-soft)}
      .lt-ui-row-ord button:disabled{opacity:.35;cursor:default}
      .lt-ui-row-info{flex:1;min-width:0}
      .lt-ui-row-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-ui-row-detail{font-size:11px;color:var(--lt-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-ui-row-note{font-size:11px;color:var(--lt-muted);line-height:1.35;margin:2px 0 0;white-space:normal}
      .lt-ui-row.off{opacity:.55}
      .lt-ui-row.off.user-off .lt-ui-row-name{text-decoration:line-through;color:var(--lt-muted)}
      .lt-ui-row.pending{border-style:dashed;border-color:var(--lt-accent);background:var(--lt-accent-soft)}
      .lt-ui-rows-hd{padding:8px 12px 4px;font-size:11px;font-weight:600;color:var(--lt-text)}
      .lt-ui-rows-note{margin:0;padding:0 12px 6px;font-size:11px;color:var(--lt-muted);line-height:1.45}
      .lt-ui-row-btn{border:0;background:var(--lt-surface-2);color:var(--lt-accent);border-radius:6px;padding:5px 10px;font:11px var(--lt-font);font-weight:600;cursor:pointer}
      .lt-ui-row-btn:hover{background:var(--lt-accent-soft)}
      .lt-ui-row-btn:disabled{opacity:.4;cursor:default;color:var(--lt-muted)}
      .lt-ui-row-act{flex:none;display:flex;align-items:center;gap:6px}
      .lt-ui-row-act button{border:0;background:var(--lt-surface-2);color:var(--lt-muted);border-radius:6px;width:28px;height:28px;cursor:pointer;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}
      .lt-ui-row-act button:hover{color:var(--lt-accent);background:var(--lt-accent-soft)}
      .lt-ui-row-exp{flex:1 1 100%;margin:0}
      .lt-ui-row-exp>summary{cursor:pointer;font-size:11px;color:var(--lt-muted);padding:4px 0;list-style:none}
      .lt-ui-row-exp>summary::-webkit-details-marker{display:none}
      .lt-ui-row-exp .lt-ui-fields{padding:4px 0 0}
      .lt-ui-logo{display:block;max-width:100%;height:auto;object-fit:contain}
      .lt-ui-sw{flex:none;position:relative;width:36px;height:20px;border:0;border-radius:10px;background:var(--lt-border);cursor:pointer;padding:0}
      .lt-ui-sw.on{background:var(--lt-ok)}
      .lt-ui-sw i{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--lt-surface);box-shadow:0 1px 2px rgba(0,0,0,.15);pointer-events:none}
      .lt-ui-sw.on i{left:18px}
      .lt-ui-rows-empty{font-size:12px;color:var(--lt-muted);padding:12px;text-align:center}
      .lt-ui-rows-add{display:flex;gap:8px;align-items:center;margin:4px 0 8px}
      .lt-ui-rows-add select{flex:1;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:var(--lt-radius);padding:6px 8px;color:var(--lt-text);font:12px var(--lt-font)}
      .lt-ui-rows-add button{background:var(--lt-surface-2);color:var(--lt-accent);border:1px dashed var(--lt-border);border-radius:10px;padding:8px 14px;font:12px var(--lt-font);font-weight:600;cursor:pointer}
      .lt-ui-rows-add button:hover{border-color:var(--lt-accent);background:var(--lt-accent-soft)}
    `;
    document.head.appendChild(s);
  }

  function _fid(f, scope) {
    return scope ? "cf-" + scope + "-" + f.k : "cf-" + f.k;
  }

  function _normOpt(o) {
    if (o && typeof o === "object") {
      const id = String(o.id != null ? o.id : o.value != null ? o.value : "");
      return { id, label: String(o.label != null ? o.label : id) };
    }
    const s = String(o);
    return { id: s, label: s };
  }

  function _fieldHTML(f, scope) {
    const id = _fid(f, scope);
    const hint = f.hint ? `<span class="lt-ui-hint">${f.hint}</span>` : "";
    const dis = f.disabled ? " disabled" : "";
    if (f.type === "bool")
      return `<label class="lt-ui-fld bool"><input type="checkbox" id="${id}"${dis}> ${f.label}${hint}</label>`;
    const tag = f.type === "select" ? `<select id="${id}"${dis}></select>`
      : f.type === "json" ? `<textarea id="${id}" rows="2"${dis}></textarea>`
        : f.type === "csv" ? `<input id="${id}"${dis}>`
          : f.type === "secret" ? `<input id="${id}" type="password" autocomplete="off"${dis}>`
            : `<input id="${id}"${f.type === "int" ? ' type="number"' : ""}${f.max && f.type === "upper" ? ` maxlength="${f.max}"` : ""}${dis}>`;
    return `<label class="lt-ui-fld${f.span ? " span" : ""}">${f.label}${hint}${tag}</label>`;
  }

  function _cfgValue(c, g, f) {
    const v = f.from ? f.from(c) : (g.nest ? (c[g.nest] || {})[f.k] : c[f.k]);
    if (f.type === "json") return JSON.stringify(v || [], null, 2);
    if (f.type === "csv") return Array.isArray(v) ? v.join(", ") : (v == null ? "" : String(v));
    return v;
  }

  function _itemValue(item, f) {
    const v = f.from ? f.from(item) : item[f.k];
    if (f.type === "json") return JSON.stringify(v || [], null, 2);
    if (f.type === "csv") return Array.isArray(v) ? v.join(", ") : (v == null ? "" : String(v));
    return v;
  }

  function _fillField(f, el, v) {
    if (f.type === "select") {
      const opts = (f.options || []).map(_normOpt);
      el.innerHTML = opts.map((o) => `<option value="${o.id.replace(/"/g, "&quot;")}"${o.id === v || o.label === v ? " selected" : ""}>${o.label}</option>`).join("");
      return;
    }
    if (f.type === "bool") el.checked = !!v;
    else if (f.type === "intAuto" && (v == null || v === "auto")) el.value = "auto";
    else el.value = v == null ? "" : String(v);
  }

  function _readField(f, root, scope) {
    const el = root.querySelector("#" + CSS.escape(_fid(f, scope)));
    if (!el) throw new Error(f.label + ": missing field");
    if (f.type === "bool") return !!el.checked;
    const raw = String(el.value || "").trim();
    if (f.type === "json") {
      let v;
      try { v = JSON.parse(raw || "[]"); } catch (e) { throw new Error(f.label + ": " + e.message); }
      if (!Array.isArray(v)) throw new Error(f.label + " must be a JSON array");
      return v;
    }
    if (f.type === "csv") {
      if (!raw) return [];
      const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
      if (f.valid) {
        for (const p of parts) {
          if (!f.valid.has(p)) throw new Error(f.label + ": unknown kind " + p);
        }
      }
      return parts;
    }
    if (f.type === "select") return raw;
    if (f.type === "upper") return raw.toUpperCase().slice(0, f.max || 64);
    if (f.type === "secret") return raw;
    if (f.type === "text") {
      if (raw && f.re && !f.re.test(raw)) throw new Error(f.label + " " + f.reWhy);
      return raw;
    }
    if (f.type === "intAuto" && raw === "auto") return "auto";
    if (!raw) throw new Error(f.label + " is empty");
    const n = Number(raw);
    if (!Number.isFinite(n) || n !== Math.floor(n)) throw new Error(f.label + " must be a whole number");
    if (f.min != null && n < f.min) throw new Error(f.label + " must be ≥ " + f.min);
    if (f.max != null && n > f.max) throw new Error(f.label + " must be ≤ " + f.max);
    return n;
  }

  function _mergeCaps(capsMerge, p) {
    const c = p.caps;
    if (!c) return;
    if (c.relay === true) capsMerge.relay = Object.assign({}, capsMerge.relay, { offer: true });
    else if (c.relay && typeof c.relay === "object") capsMerge.relay = Object.assign({}, capsMerge.relay, c.relay);
    if (c.region !== undefined) capsMerge.region = c.region;
    if (c.uptime !== undefined) capsMerge.uptime = c.uptime;
    if (c.roles !== undefined) capsMerge.roles = c.roles;
    if (c.signal !== undefined) capsMerge.signal = c.signal;
    if (c.push !== undefined) capsMerge.push = c.push;
  }

  function _buildPatch(groups, root) {
    const patch = {};
    const capsMerge = {};
    for (const g of groups) for (const f of (g.fields || [])) {
      const v = _readField(f, root);
      if (f.to) {
        const p = f.to(v);
        if (p.caps) _mergeCaps(capsMerge, p);
        else Object.assign(patch, p);
      } else if (g.nest) (patch[g.nest] = patch[g.nest] || {})[f.k] = v;
      else patch[f.k] = v;
    }
    if (Object.keys(capsMerge).length) patch.caps = capsMerge;
    return patch;
  }

  function _applyFieldToItem(item, f, v) {
    if (f.to) {
      const p = f.to.length >= 2 ? f.to(v, item) : f.to(v);
      Object.assign(item, p);
    } else item[f.k] = v;
  }

  function _rowFields(item, idx) {
    const f = item.fields;
    return typeof f === "function" ? f(item, idx) : (f || []);
  }

  function _readItemFields(item, fields, root) {
    const next = Object.assign({}, item);
    for (const f of fields) {
      const v = _readField(f, root, item.id);
      _applyFieldToItem(next, f, v);
    }
    return next;
  }

  function _rowsMountHTML(g) {
    if (!g.rows) return "";
    const mk = (r, i) => {
      const id = r.id != null ? String(r.id) : String(i);
      const key = r.id != null ? g.part + "-" + id : g.part;
      const hd = r.title ? `<div class="lt-ui-rows-hd">${r.title}</div>` : "";
      const nt = r.note ? `<p class="lt-ui-rows-note">${r.note}</p>` : "";
      return hd + nt + `<div data-rows="${key}"></div>`;
    };
    if (Array.isArray(g.rows)) return g.rows.map(mk).join("");
    return mk(g.rows, 0);
  }

  function _rowSpecs(g) {
    if (!g.rows) return [];
    return Array.isArray(g.rows) ? g.rows : [Object.assign({ id: null }, g.rows)];
  }

  function settings(spec) {
    const { mount, groups, read, save, where } = spec;
    let dead = false;
    ensureStyle();
    mount.classList.add("lt-ui-set");
    mount.innerHTML = groups.map((g) => `
      <details class="lt-ui-grp"${g.open ? " open" : ""}>
        <summary>${g.title}<span class="lt-ui-why">${g.why || ""}</span></summary>
        ${g.note ? `<p class="lt-ui-note">${g.note}</p>` : ""}
        <div class="lt-ui-fields">
          ${(g.fields || []).map((f) => _fieldHTML(f)).join("")}
          <div class="lt-ui-where" id="w-${g.part}"></div>
        </div>
        ${_rowsMountHTML(g)}
      </details>`).join("")
      + `<div class="lt-ui-save"><button type="button" data-a="save">Save</button><span class="lt-ui-msg" data-a="msg"></span></div>`;

    // A group whose subject is a list gets that list here rather than in its own panel:
    // one settings screen, one way of building it, whatever shape the setting happens to be.
    const lists = new Map();
    for (const g of groups) {
      for (const r of _rowSpecs(g)) {
        const id = r.id != null ? String(r.id) : null;
        const key = id ? g.part + "-" + id : g.part;
        const el = mount.querySelector(`[data-rows="${key}"]`);
        if (!el) continue;
        lists.set(key, rows(Object.assign({}, r, { mount: el, items: [] })));
      }
    }

    async function refresh() {
      if (dead) return;
      const c = await read();
      for (const g of groups) for (const f of (g.fields || [])) {
        const el = mount.querySelector("#" + CSS.escape(_fid(f)));
        if (!el) continue;
        _fillField(f, el, _cfgValue(c, g, f));
      }
      for (const g of groups) {
        for (const r of _rowSpecs(g)) {
          const id = r.id != null ? String(r.id) : null;
          const key = id ? g.part + "-" + id : g.part;
          const list = lists.get(key);
          if (list && r.items) await list.refresh(r.items());
        }
      }
      if (where) {
        const w = await where();
        for (const g of groups) {
          const el = mount.querySelector("#w-" + g.part);
          if (el && w[g.part] != null) el.textContent = w[g.part];
        }
      }
    }

    mount.querySelector('[data-a="save"]').onclick = async () => {
      const msg = mount.querySelector('[data-a="msg"]');
      try {
        for (const list of lists.values()) await list.flush();
        const patch = _buildPatch(groups, mount);
        const detail = await save(patch);
        await refresh();
        msg.style.color = "var(--lt-ok)";
        msg.textContent = detail != null ? String(detail) : t("saved", "已儲存", "已保存");
      } catch (e) {
        msg.style.color = "var(--lt-danger)";
        msg.textContent = String(e.message || e);
      }
    };

    function destroy() {
      dead = true;
      for (const list of lists.values()) list.destroy();
      lists.clear();
      mount.classList.remove("lt-ui-set");
      mount.innerHTML = "";
    }

    refresh();
    return { refresh, destroy, row: (key) => lists.get(key) || null };
  }

  function rows(spec) {
    const { mount, ordered, addable, removable, onChange, onFlush, emptyText, actions } = spec;
    // A row that cannot be off has no business showing a switch.
    const toggleable = spec.toggleable !== false;
    let dead = false;
    let items = (Array.isArray(spec.items) ? spec.items : []).map((it) => Object.assign({}, it));
    // Editing a field re-renders the list, so the open/closed state has to outlive the
    // DOM — otherwise the panel you are typing in shuts itself the moment you change it.
    const opened = new Set();
    ensureStyle();
    mount.classList.add("lt-ui-rows");

    async function emit(next, flush) {
      items = next.map((it) => Object.assign({}, it));
      const fn = flush && onFlush ? onFlush : onChange;
      if (!fn) { render(); return; }
      const out = await fn(items.map((it) => Object.assign({}, it)), { flush: !!flush });
      if (Array.isArray(out)) items = out.map((it) => Object.assign({}, it));
      render();
    }

    function bindRowFields(rowEl, item, idx) {
      const fields = _rowFields(item, idx);
      if (!fields.length) return;
      const sync = async () => {
        try {
          const next = _readItemFields(item, fields, rowEl);
          const copy = items.slice();
          copy[idx] = next;
          await emit(copy);
        } catch (e) {
          // Nothing was written, so the box must stop showing a value that is not stored.
          render();
          LT.ui.alert(String(e.message || e));
        }
      };
      rowEl.querySelectorAll("input,select,textarea").forEach((el) => {
        el.addEventListener("change", sync);
        if (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && el.type !== "checkbox"))
          el.addEventListener("blur", sync);
      });
    }

    function render() {
      if (dead) return;
      mount.textContent = "";
      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "lt-ui-rows-empty";
        empty.textContent = emptyText || t("No items", "沒有項目", "没有项目");
        mount.appendChild(empty);
      } else {
        items.forEach((item, idx) => {
          const fields = _rowFields(item, idx);
          const row = document.createElement("div");
          const userOff = toggleable && !item.on;
          const dim = userOff || !!item.rowOff;
          let cls = "lt-ui-row";
          if (dim) cls += " off";
          if (userOff) cls += " user-off";
          if (item.pending) cls += " pending";
          row.className = cls;
          const ord = ordered ? `<div class="lt-ui-row-ord">
            <button type="button" data-a="up" aria-label="Move up" title="Move up"${idx === 0 ? " disabled" : ""}>↑</button>
            <button type="button" data-a="dn" aria-label="Move down" title="Move down"${idx === items.length - 1 ? " disabled" : ""}>↓</button>
          </div>` : "";
          const rm = removable ? `<button type="button" data-a="rm" aria-label="Remove" title="Remove">×</button>` : "";
          const exp = fields.length
            ? `<details class="lt-ui-row-exp"${opened.has(item.id) ? " open" : ""}><summary>Settings</summary><div class="lt-ui-fields">${fields.map((f) => _fieldHTML(f, item.id)).join("")}</div></details>`
            : "";
          const sw = toggleable
            ? `<button type="button" class="lt-ui-sw${item.on ? " on" : ""}" data-a="sw" aria-label="${item.on ? "On" : "Off"}" title="${item.on ? "On" : "Off"}"><i></i></button>`
            : "";
          const rowActs = (actions || []).map((a) => {
            const dis = typeof a.disabled === "function" ? a.disabled(item, idx) : !!a.disabled;
            return `<button type="button" class="lt-ui-row-btn" data-a="${a.key}"${dis ? " disabled" : ""}>${a.label}</button>`;
          }).join("");
          const act = sw || rm || rowActs ? `<div class="lt-ui-row-act">${rowActs}${sw}${rm}</div>` : "";
          const note = item.note ? `<div class="lt-ui-row-note"></div>` : "";
          row.innerHTML = `${ord}<div class="lt-ui-row-info"><div class="lt-ui-row-name"></div>${note}<div class="lt-ui-row-detail"></div></div>${act}${exp}`;
          row.querySelector(".lt-ui-row-name").textContent = item.name || item.id;
          if (item.note) row.querySelector(".lt-ui-row-note").textContent = item.note;
          row.querySelector(".lt-ui-row-detail").textContent = item.detail || "";
          for (const f of fields) {
            const el = row.querySelector("#" + CSS.escape(_fid(f, item.id)));
            if (el) _fillField(f, el, _itemValue(item, f));
          }
          if (ordered) {
            row.querySelector('[data-a="up"]').onclick = () => {
              if (idx <= 0) return;
              const next = items.slice();
              const t = next[idx - 1]; next[idx - 1] = next[idx]; next[idx] = t;
              emit(next);
            };
            row.querySelector('[data-a="dn"]').onclick = () => {
              if (idx >= items.length - 1) return;
              const next = items.slice();
              const t = next[idx + 1]; next[idx + 1] = next[idx]; next[idx] = t;
              emit(next);
            };
          }
          const swBtn = row.querySelector('[data-a="sw"]');
          if (swBtn) swBtn.onclick = () => {
            const next = items.slice();
            next[idx] = Object.assign({}, next[idx], { on: !next[idx].on });
            emit(next);
          };
          const rmBtn = row.querySelector('[data-a="rm"]');
          if (rmBtn) rmBtn.onclick = () => emit(items.filter((_, i) => i !== idx));
          for (const a of (actions || [])) {
            const btn = row.querySelector('[data-a="' + a.key + '"]');
            if (!btn || btn.disabled) continue;
            btn.onclick = () => {
              if (typeof spec.onAction === "function") spec.onAction(a.key, item, idx);
            };
          }
          const det = row.querySelector(".lt-ui-row-exp");
          if (det) det.addEventListener("toggle", () => {
            if (det.open) opened.add(item.id); else opened.delete(item.id);
          });
          bindRowFields(row, item, idx);
          mount.appendChild(row);
        });
      }
      if (addable) {
        const bar = document.createElement("div");
        bar.className = "lt-ui-rows-add";
        const sel = document.createElement("select");
        sel.className = "lt-ui-rows-add-sel";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = addable.label || t("Add", "加入", "加入");
        bar.appendChild(sel);
        bar.appendChild(btn);
        mount.appendChild(bar);
        const loadChoices = async () => {
          const raw = typeof addable.choices === "function" ? await addable.choices() : addable.choices;
          const choices = (raw || []).map(_normOpt);
          sel.innerHTML = choices.map((c) => `<option value="${c.id.replace(/"/g, "&quot;")}">${c.label}</option>`).join("");
        };
        btn.onclick = async () => {
          const id = sel.value;
          if (!id) return;
          const label = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : id;
          let row;
          if (typeof addable.build === "function") row = await addable.build(id, label);
          else {
            if (items.some((it) => it.id === id)) return;
            row = { id, name: label, on: true, detail: "" };
          }
          if (!row || !row.id) return;
          await emit(items.concat([row]));
        };
        loadChoices();
      }
    }

    // A list is read from storage, so callers hand over either the rows themselves or the
    // function that fetches them — a spec declares `items` as a getter, and handing that same
    // getter straight back to refresh has to mean the obvious thing.
    async function refresh(nextItems) {
      if (nextItems) {
        const got = typeof nextItems === "function" ? await nextItems() : await nextItems;
        spec.items = Array.isArray(got) ? got : [];
      }
      if (dead) return;
      items = (spec.items || []).map((it) => Object.assign({}, it));
      render();
    }

    function mapItems(fn) {
      if (dead || typeof fn !== "function") return;
      items = items.map((it, i) => {
        const patch = fn(it, i);
        return patch ? Object.assign({}, it, patch) : it;
      });
      render();
    }

    async function append(item, opts) {
      if (dead || !item) return;
      const next = items.concat([Object.assign({}, item)]);
      if (opts && opts.persist === false) {
        items = next;
        render();
        return;
      }
      await emit(next);
    }

    async function flush() {
      if (dead || !items.some((it) => it.pending)) return;
      await emit(items.slice(), true);
    }

    function destroy() {
      dead = true;
      mount.classList.remove("lt-ui-rows");
      mount.innerHTML = "";
    }

    render();
    return { refresh, destroy, mapItems, append, flush };
  }

  function hint(item) {
    if (item.type === "confirm") return `lt.ok() / lt.yes()  or  lt.no() / lt.cancel()  (or lt.a(#${item.id}, true|false))`;
    if (item.type === "choice") return `lt.a("option") or lt.a(index)  |  lt.cancel()`;
    if (item.type === "alert") return `lt.ok()  (dismiss)`;
    if (item.type === "pinchange") return `lt.a({old, neu}) or lt.a({answers, neu})  |  lt.cancel()`;
    if (item.type === "pinset") return `lt.a({neu})  |  lt.cancel()`;
    if (item.type === "unlock") return `lt.a({pin}) or lt.a({answers:[…]})  |  lt.cancel()`;
    return `lt.a("text")  |  lt.cancel()`;
  }

  function logAsk(item) {
    console.info(
      `%c[lt:ask #${item.id} ${item.type}]%c ${item.message}\n  → ${hint(item)}`,
      "color:#fc6;font-weight:bold",
      "color:inherit"
    );
  }

  function find(id) {
    if (id == null) return queue[0] || null;
    const n = +id;
    return queue.find((q) => q.id === n) || null;
  }

  function settle(item, value) {
    const i = queue.indexOf(item);
    if (i < 0) return false;
    queue.splice(i, 1);
    if (item.el && item.el.remove) item.el.remove();
    item.resolve(value);
    if (item.type !== "password" && item.type !== "pinchange" && item.type !== "pinset" && item.type !== "unlock")
      console.info(`%c[lt:ask #${item.id}]%c answered`, "color:#8bd", "", value);
    return true;
  }

  function choiceLabel(c) {
    if (c && typeof c === "object") return String(c.label != null ? c.label : (c.id != null ? c.id : ""));
    return String(c);
  }
  function choiceOut(c) {
    if (c && typeof c === "object" && c.id != null) return c.id;
    return c;
  }
  function choicePick(opts, value) {
    if (typeof value === "number" && value >= 0 && value < opts.length) return choiceOut(opts[value]);
    const asNum = +value;
    if (String(asNum) === String(value) && asNum >= 0 && asNum < opts.length) return choiceOut(opts[asNum]);
    for (const c of opts) {
      if (c === value) return choiceOut(c);
      if (c && typeof c === "object") {
        if (c.id === value || c.label === value) return choiceOut(c);
      } else if (String(c) === String(value)) return choiceOut(c);
    }
    return undefined;
  }

  /** Answer latest ask, or #id. value semantics depend on type. */
  function answer(value, id) {
    // lt.a(id, value) when first arg looks like ask id and second is provided
    if (arguments.length >= 2 && find(+value)) {
      id = +value;
      value = arguments[1];
    }
    const item = find(id);
    if (!item) {
      console.warn("[lt:ask] nothing pending", id != null ? "#" + id : "(queue empty)");
      return false;
    }
    if (item.type === "confirm") {
      return settle(item, value === true || value === "y" || value === "yes" || value === 1 || value === "1");
    }
    if (item.type === "choice") {
      const opts = item.choices || [];
      const picked = choicePick(opts, value);
      if (picked === undefined) {
        console.warn("[lt:ask] choice must be option or index", opts);
        return false;
      }
      return settle(item, picked);
    }
    if (item.type === "alert") return settle(item, undefined);
    if (item.type === "pinchange" || item.type === "pinset") return false;
    if (item.type === "unlock") {
      if (value && typeof value === "object") return settle(item, value);
      if (typeof value === "string") return settle(item, { pin: value });
      return false;
    }
    if (value === undefined) value = item.default == null ? "" : item.default;
    return settle(item, value == null ? null : String(value));
  }

  function ok(id) {
    const item = find(id);
    if (!item) return answer(undefined, id);
    if (item.type === "pinchange" || item.type === "pinset" || item.type === "unlock" || item.type === "password") return false;
    if (item.type === "confirm" || item.type === "alert") return settle(item, item.type === "alert" ? undefined : true);
    if (item.type === "choice") {
      console.warn("[lt:ask] use lt.a(option|index) for choice");
      return false;
    }
    return settle(item, item.default == null ? "" : String(item.default));
  }

  function cancel(id) {
    const item = find(id);
    if (!item) {
      console.warn("[lt:ask] nothing pending");
      return false;
    }
    if (item.type === "confirm") return settle(item, false);
    if (item.type === "alert") return settle(item, undefined);
    return settle(item, null);
  }

  function pending() {
    const rows = queue.map((q) => ({ id: q.id, type: q.type, message: q.message, default: q.default, choices: q.choices }));
    if (rows.length) console.table(rows);
    else console.info("[lt:ask] queue empty");
    return rows;
  }

  function mountDom(item) {
    if (typeof document === "undefined" || !document.body) return;
    ensureStyle();
    const mask = document.createElement("div");
    mask.className = "lt-ui-mask";
    item.el = mask;

    if (item.type === "alert") {
      mask.innerHTML = `<div class="lt-ui-box"><p></p><div class="meta"></div><div class="row"><button data-a="ok">${t("Dismiss", "關閉", "关闭")}</button></div></div>`;
      mask.querySelector("p").textContent = item.message;
      mask.querySelector(".meta").textContent = `#${item.id} · console: lt.ok()`;
      mask.querySelector('[data-a="ok"]').onclick = () => settle(item, undefined);
      document.body.appendChild(mask);
      mask.querySelector('[data-a="ok"]').focus();
      return;
    }

    if (item.type === "confirm") {
      mask.innerHTML = `<div class="lt-ui-box"><p></p><div class="meta"></div><div class="row"><button class="sec" data-a="no">${t("Cancel", "取消", "取消")}</button><button data-a="yes">${t("Confirm", "確定", "确定")}</button></div></div>`;
      mask.querySelector("p").textContent = item.message;
      mask.querySelector(".meta").textContent = `#${item.id} · console: lt.ok() / lt.cancel()`;
      mask.querySelector('[data-a="yes"]').onclick = () => settle(item, true);
      mask.querySelector('[data-a="no"]').onclick = () => settle(item, false);
      document.body.appendChild(mask);
      mask.querySelector('[data-a="yes"]').focus();
      return;
    }

    if (item.type === "choice") {
      const opts = item.choices || [];
      mask.innerHTML = `<div class="lt-ui-box"><p></p><div class="meta"></div><select></select><div class="row"><button class="sec" data-a="cancel">${t("Cancel", "取消", "取消")}</button><button data-a="ok">${t("Confirm", "確定", "确定")}</button></div></div>`;
      mask.querySelector("p").textContent = item.message;
      mask.querySelector(".meta").textContent = `#${item.id} · console: lt.a(0..${Math.max(0, opts.length - 1)}) or lt.a("label")`;
      const sel = mask.querySelector("select");
      opts.forEach((c, i) => {
        const o = document.createElement("option");
        o.value = String(i);
        o.textContent = choiceLabel(c);
        sel.appendChild(o);
      });
      mask.querySelector('[data-a="ok"]').onclick = () => settle(item, choiceOut(opts[+sel.value]));
      mask.querySelector('[data-a="cancel"]').onclick = () => settle(item, null);
      document.body.appendChild(mask);
      sel.focus();
      return;
    }

    if (item.type === "unlock") {
      const both = item.mode !== "key";
      const keyOnly = item.mode === "key";
      mask.innerHTML = `<div class="lt-ui-box"><p></p>${both ? `<input data-f="pin" type="password" placeholder="PIN" autocomplete="current-password">` : ""}<label class="chk" data-f="keywrap" style="${both ? "" : "display:none"}"><input type="checkbox" data-f="key"> ${t("Use key", "使用鑰匙", "使用钥匙")}</label><div data-f="keys" style="${keyOnly ? "" : "display:none"}">${threeAnswersHtml({ legacy: true })}${item.needTid ? '<input data-f="tid" placeholder="traceid" autocomplete="off">' : ""}</div><div class="row"><button class="sec" data-a="cancel">${t("Cancel", "取消", "取消")}</button><button data-a="ok">${t("Confirm", "確定", "确定")}</button></div></div>`;
      mask.querySelector("p").textContent = item.message || (keyOnly ? t("Key", "鑰匙", "钥匙") : "PIN");
      const pin = mask.querySelector('[data-f="pin"]');
      const key = mask.querySelector('[data-f="key"]');
      const keys = mask.querySelector('[data-f="keys"]');
      const tid = mask.querySelector('[data-f="tid"]');
      if (tid && item.tid) tid.value = item.tid;
      const min = (window.LT.Vault && LT.Vault.PIN_MIN) || 4;
      const p = mask.querySelector("p");
      const usingKey = () => keyOnly || !!(key && key.checked);
      const sync = () => {
        const off = usingKey();
        if (pin) pin.disabled = off;
        if (keys) keys.style.display = off ? "" : "none";
      };
      if (key) key.onchange = sync;
      const readA = () => ["q1", "q2", "q3"].map((k) => String((mask.querySelector('[data-f="' + k + '"]') || {}).value || "").trim());
      const submit = () => {
        if (usingKey()) {
          const a = readA();
          if (a.some((s) => !s)) { p.textContent = t("Fill in all three answers", "三個答案都要填", "三个答案都要填"); return; }
          const out = { answers: a };
          if (tid) out.tid = String(tid.value || "").trim();
          return settle(item, out);
        }
        const v = pin ? pin.value : "";
        if (v.length < min) { p.textContent = t("PIN is too short, at least:", "PIN 太短，至少要有：", "PIN 太短，至少要有：") + " " + min; return; }
        settle(item, { pin: v });
      };
      mask.querySelector('[data-a="ok"]').onclick = submit;
      mask.querySelector('[data-a="cancel"]').onclick = () => settle(item, null);
      wireThreeAnswers(keys, submit);
      mask.onkeydown = (e) => {
        if (e.key === "Escape") settle(item, null);
        if (e.key === "Enter") { e.preventDefault(); submit(); }
      };
      document.body.appendChild(mask);
      (keyOnly ? mask.querySelector('[data-f="q1"]') : pin).focus();
      return;
    }

    if (item.type === "pinchange" || item.type === "pinset") {
      const setOnly = item.type === "pinset";
      mask.innerHTML = `<div class="lt-ui-box"><p></p>${setOnly ? "" : `<input data-f="old" type="password" placeholder="${t("Current PIN", "現在的 PIN", "现在的 PIN")}" autocomplete="current-password"><label class="chk"><input type="checkbox" data-f="key"> ${t("Use key", "使用鑰匙", "使用钥匙")}</label><div data-f="keys" style="display:none">${threeAnswersHtml({ legacy: true })}</div>` }<input data-f="neu" type="password" placeholder="${t("New PIN", "新的 PIN", "新的 PIN")}" autocomplete="new-password"><input data-f="again" type="password" placeholder="${t("New PIN again", "再輸入一次", "再输入一次")}" autocomplete="new-password"><div class="row"><button class="sec" data-a="cancel">${t("Cancel", "取消", "取消")}</button><button data-a="ok">${t("Confirm", "確定", "确定")}</button></div></div>`;
      mask.querySelector("p").textContent = item.message === "Change PIN" ? t("Change PIN", "更改 PIN", "更改 PIN") : setOnly && (!item.message || item.message === "New PIN") ? t("Set a PIN for this device", "為這部裝置設 PIN", "为这部设备设 PIN") : item.message || "PIN";
      const old = mask.querySelector('[data-f="old"]');
      const neu = mask.querySelector('[data-f="neu"]');
      const again = mask.querySelector('[data-f="again"]');
      const key = mask.querySelector('[data-f="key"]');
      const keys = mask.querySelector('[data-f="keys"]');
      const min = (window.LT.Vault && LT.Vault.PIN_MIN) || 4;
      const p = mask.querySelector("p");
      const syncKey = () => {
        const off = !!(key && key.checked);
        if (old) old.disabled = off;
        if (keys) keys.style.display = off ? "" : "none";
      };
      if (key) key.onchange = syncKey;
      if (keys) wireThreeAnswers(keys, () => neu.focus());
      const submit = () => {
        const b = neu.value, c = again.value;
        if (setOnly && !b && !c) return settle(item, null);
        if (b.length < min) { p.textContent = t("PIN is too short, at least:", "PIN 太短，至少要有：", "PIN 太短，至少要有：") + " " + min; return; }
        if (b !== c) { p.textContent = t("The two PINs differ", "兩次輸入不一樣", "两次输入不一样"); return; }
        if (setOnly) return settle(item, { neu: b });
        if (key && key.checked) {
          const a = ["q1", "q2", "q3"].map((k) => String((mask.querySelector('[data-f="' + k + '"]') || {}).value || "").trim());
          if (a.some((s) => !s)) { p.textContent = t("Fill in all three answers", "三個答案都要填", "三个答案都要填"); return; }
          return settle(item, { answers: a, neu: b });
        }
        const cur = old.value;
        if (cur.length < min) { p.textContent = t("PIN is too short, at least:", "PIN 太短，至少要有：", "PIN 太短，至少要有：") + " " + min; return; }
        if (cur === b) { p.textContent = t("Same as the current PIN", "和現在的 PIN 一樣", "和现在的 PIN 一样"); return; }
        settle(item, { old: cur, neu: b });
      };
      mask.querySelector('[data-a="ok"]').onclick = submit;
      mask.querySelector('[data-a="cancel"]').onclick = () => settle(item, null);
      const esc = (e) => { if (e.key === "Escape") settle(item, null); };
      if (old) old.onkeydown = (e) => {
        esc(e);
        if (e.key === "Enter") { e.preventDefault(); neu.focus(); }
      };
      neu.onkeydown = (e) => {
        esc(e);
        if (e.key === "Enter") { e.preventDefault(); again.focus(); }
      };
      again.onkeydown = (e) => {
        esc(e);
        if (e.key === "Enter") { e.preventDefault(); submit(); }
      };
      document.body.appendChild(mask);
      (old || neu).focus();
      return;
    }

    // prompt | password
    const inputType = item.type === "password" ? "password" : "text";
    mask.innerHTML = `<div class="lt-ui-box"><p></p><div class="meta"></div><input><div class="row"><button class="sec" data-a="cancel">${t("Cancel", "取消", "取消")}</button><button data-a="ok">${t("Confirm", "確定", "确定")}</button></div></div>`;
    mask.querySelector("p").textContent = item.message;
    mask.querySelector(".meta").textContent = `#${item.id} · console: lt.a("…")`;
    const input = mask.querySelector("input");
    input.type = inputType;
    input.value = item.default == null ? "" : String(item.default);
    const submitPw = () => settle(item, input.value);
    mask.querySelector('[data-a="ok"]').onclick = submitPw;
    mask.querySelector('[data-a="cancel"]').onclick = () => settle(item, null);
    input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); submitPw(); }
      if (e.key === "Escape") settle(item, null);
    };
    document.body.appendChild(mask);
    input.focus();
    if (inputType === "text") input.select();
  }

  /**
   * Universal ask. Spec:
   *   { type:'prompt'|'password'|'confirm'|'choice'|'alert', message, default?, choices? }
   * Or positional helpers below. Returns Promise (null = cancel for prompt/choice).
   */
  function ask(spec) {
    if (typeof spec === "string") spec = { type: "prompt", message: spec };
    const type = spec.type || "prompt";
    const item = {
      id: ++seq,
      type,
      message: String(spec.message == null ? "" : spec.message),
      default: spec.default,
      useKey: !!spec.useKey,
      mode: spec.mode || "",
      tid: spec.tid || "",
      needTid: !!spec.needTid,
      choices: spec.choices ? spec.choices.slice() : undefined,
      el: null,
      resolve: null,
    };
    const p = new Promise((resolve) => { item.resolve = resolve; });
    queue.push(item);
    logAsk(item);
    try { mountDom(item); } catch (e) { console.warn("[lt:ask] DOM unavailable — answer via console only", e); }
    return p;
  }

  function bannerHost() {
    if (typeof document === "undefined") return null;
    const f = document.fullscreenElement;
    return (f && f !== document.documentElement ? f : null) || document.getElementById("root") || document.body;
  }

  function banner(spec) {
    const s = spec && typeof spec === "object" ? spec : { body: String(spec || "") };
    const ms = s.ms == null ? 7000 : +s.ms;
    if (typeof document === "undefined" || !document.body) {
      console.info("[lt:banner]", s.title || "", s.body || "");
      if (typeof s.onDone === "function") s.onDone();
      return Promise.resolve();
    }
    ensureStyle();
    const el = document.createElement("div");
    el.className = "lt-ui-banner";
    el.innerHTML = `<div class="hd"><b></b><span class="st"></span></div><div class="bd"></div><div class="acts"></div>`;
    el.querySelector("b").textContent = String(s.title || "Notify");
    el.querySelector(".bd").textContent = String(s.body || "");
    const acts = el.querySelector(".acts");
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(tid);
      try { document.removeEventListener("fullscreenchange", onFs); } catch {}
      try { el.remove(); } catch {}
      if (typeof s.onDone === "function") s.onDone();
    };
    const mkAct = (label, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      if (cls) b.className = cls;
      b.textContent = label;
      b.onclick = (e) => {
        e.stopPropagation();
        try { if (typeof fn === "function") fn(); } catch (err) { console.error(err); }
        finish();
      };
      acts.appendChild(b);
    };
    if (typeof s.onOpen === "function") mkAct(String(s.openLabel || "Open"), "pri", s.onOpen);
    else if (typeof s.onClick === "function") mkAct(String(s.openLabel || "Open"), "pri", s.onClick);
    if (typeof s.onInbox === "function") mkAct("Inbox", "", s.onInbox);
    mkAct("Dismiss", "", () => { if (typeof s.onDismiss === "function") s.onDismiss(); });
    const host = bannerHost();
    (host || document.body).appendChild(el);
    const onFs = () => {
      const next = bannerHost();
      if (next && el.parentNode !== next) next.appendChild(el);
    };
    document.addEventListener("fullscreenchange", onFs);
    let tid = setTimeout(finish, ms);
    el.onmouseenter = () => clearTimeout(tid);
    el.onmouseleave = () => { tid = setTimeout(finish, ms); };
    return Promise.resolve();
  }

  const LOGO_MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

  function logoImg(meta, opts) {
    opts = opts || {};
    if (typeof document === "undefined") return null;
    ensureStyle();
    let normalized;
    try {
      normalized = LT.PathDB.normLogo(meta || {});
    } catch (e) {
      if (typeof opts.onFail === "function") opts.onFail(e);
      return null;
    }
    if (!normalized.logoPath && !normalized.logoUrl) return null;

    const img = document.createElement("img");
    img.className = opts.className || "lt-ui-logo";
    if (opts.alt != null) img.alt = String(opts.alt);
    else img.alt = "";

    let objectUrl = null;
    let revoked = false;
    const revoke = () => {
      if (revoked || !objectUrl) return;
      revoked = true;
      try { URL.revokeObjectURL(objectUrl); } catch {}
      objectUrl = null;
    };
    img.revoke = revoke;

    const fail = (err) => {
      revoke();
      if (typeof opts.onFail === "function") opts.onFail(err);
      else img.remove();
    };

    if (normalized.logoPath) {
      const resolve = opts.resolve;
      if (typeof resolve !== "function") {
        fail(new Error("logoPath requires opts.resolve(path)"));
        return null;
      }
      img.addEventListener("load", () => revoke());
      img.addEventListener("error", () => fail(new Error("logo image failed to load")));
      Promise.resolve(resolve(normalized.logoPath)).then((bytes) => {
        if (bytes == null) { fail(new Error("logo resolve returned no bytes")); return; }
        const leaf = normalized.logoPath[normalized.logoPath.length - 1];
        const ext = LT.PathDB._logoLeafExt(leaf);
        const mime = LOGO_MIME[ext];
        if (!mime) { fail(new Error("unsupported logo image type")); return; }
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        img.src = objectUrl;
      }).catch((e) => fail(e));
      return img;
    }

    img.referrerPolicy = "no-referrer";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => fail(new Error("logo URL failed to load")));
    img.src = normalized.logoUrl;
    return img;
  }

  function fail(err) {
    const m = String(err && err.message || err || "failed");
    const gate = typeof document !== "undefined" ? document.getElementById("gate") : null;
    const box = typeof document !== "undefined" ? document.getElementById("err") : null;
    if (box && gate && gate.style.display !== "none") {
      box.textContent = m;
      return Promise.resolve();
    }
    return ask({ type: "alert", message: m });
  }
  function prompt(message, def) { return ask({ type: "prompt", message, default: def }); }
  function password(message, extra) {
    if (typeof message === "object" && message) return ask(Object.assign({ type: "password", default: "" }, message));
    return ask(Object.assign({ type: "password", message, default: "" }, extra || {}));
  }
  function confirm(message) { return ask({ type: "confirm", message }); }
  function choice(message, choices) { return ask({ type: "choice", message, choices: choices || [] }); }
  function alert(message) {
    // non-blocking toast + optional blocking ask when opts.block
    if (typeof message === "object" && message && message.block) {
      return ask({ type: "alert", message: message.message || "" });
    }
    ensureStyle();
    console.info("[lt]", message);
    if (typeof document !== "undefined" && document.body) {
      const t = document.createElement("div");
      t.className = "lt-ui-toast";
      t.textContent = String(message);
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 2800);
    }
    return Promise.resolve();
  }

  // Available before kernel: answer any ask from DevTools immediately.
  window.lt = Object.assign(window.lt || {}, {
    a: answer, answer, ok, cancel, asks: pending,
  });

  // One drag for app floats and the call self-view. Coordinates are body px (LT.chrome.px).
  function fpx(n) {
    const c = window.LT && LT.chrome;
    return c && typeof c.px === "function" ? c.px(n) : +n || 0;
  }
  function fbox(box) {
    const b = typeof box === "function" ? box() : box || {};
    return { w: Math.max(1, +b.w || 0), h: Math.max(1, +b.h || 0) };
  }
  function fclamp(b, box, min) {
    const mw = (min && min.w) || 48, mh = (min && min.h) || 48;
    const w = Math.max(mw, Math.min(+b.w || mw, box.w));
    const h = Math.max(mh, Math.min(+b.h || mh, box.h));
    return {
      x: Math.round(Math.max(0, Math.min(+b.x || 0, box.w - w))),
      y: Math.round(Math.max(0, Math.min(+b.y || 0, box.h - h))),
      w: Math.round(w), h: Math.round(h),
    };
  }
  function fsnap(b, box, margin) {
    const g = margin == null ? 28 : margin;
    let x = b.x, y = b.y;
    if (x < g) x = 0;
    else if (box.w - (x + b.w) < g) x = Math.max(0, box.w - b.w);
    if (y < g) y = 0;
    else if (box.h - (y + b.h) < g) y = Math.max(0, box.h - b.h);
    return { x, y, w: b.w, h: b.h };
  }
  function fat(name, w, h, box, pad, avoid) {
    const p = pad == null ? 8 : pad;
    const a = avoid || {};
    const l = p + (a.l || 0), t = p + (a.t || 0), r = p + (a.r || 0), bt = p + (a.b || 0);
    const right = name === "tr" || name === "br";
    const bottom = name === "bl" || name === "br";
    return fclamp({ x: right ? box.w - w - r : l, y: bottom ? box.h - h - bt : t, w, h }, box, { w: Math.min(w, box.w), h: Math.min(h, box.h) });
  }
  function fnearest(b, box) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return (cy < box.h / 2 ? "t" : "b") + (cx < box.w / 2 ? "l" : "r");
  }
  function fbind(o) {
    const handle = o && o.handle;
    if (!handle) return () => {};
    const min = o.min || { w: 120, h: 80 };
    const down = (e) => {
      if (e.button) return;
      if (o.ignore && e.target.closest && e.target.closest(o.ignore)) return;
      const resizing = !!(o.resize && (e.currentTarget === o.resize || (o.resize.contains && o.resize.contains(e.target))));
      const start = o.read();
      const sx = e.clientX, sy = e.clientY;
      if (o.onStart) o.onStart(resizing);
      const move = (ev) => {
        if (ev.cancelable) ev.preventDefault();
        const dx = fpx(ev.clientX - sx), dy = fpx(ev.clientY - sy);
        const box = fbox(o.box);
        const next = resizing
          ? { x: start.x, y: start.y, w: start.w + dx, h: start.h + dy }
          : { x: start.x + dx, y: start.y + dy, w: start.w, h: start.h };
        o.write(fclamp(next, box, min));
      };
      const up = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        const box = fbox(o.box);
        let b = fclamp(o.read(), box, min);
        let corner = "";
        if (!resizing && o.snap === "corner") {
          corner = fnearest(b, box);
          b = fat(corner, b.w, b.h, box, o.pad, o.avoid && o.avoid());
        } else if (!resizing && o.snap !== "none") b = fclamp(fsnap(b, box, o.margin), box, min);
        o.write(b);
        if (o.onEnd) o.onEnd(b, { corner, resizing });
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
      e.preventDefault();
    };
    handle.addEventListener("pointerdown", down);
    if (o.resize && o.resize !== handle) o.resize.addEventListener("pointerdown", down);
    return () => {
      handle.removeEventListener("pointerdown", down);
      if (o.resize && o.resize !== handle) o.resize.removeEventListener("pointerdown", down);
    };
  }

  // Touch and pen hold is the only context-menu gesture. Apps listen for `contextmenu`.
  // A native long-press (trusted) is swallowed for the life of the press so it cannot open a second menu.
  // Hold, then drag, selects text unless the page claimed the move or the target sits in [data-lt-hold].
  const HOLD_MS = 480;
  const HOLD_SLOP = 8;
  function installPress() {
    if (typeof document === "undefined" || !document.documentElement) return;
    const w = document.defaultView || window;
    if (w.__ltUiPress) return;
    w.__ltUiPress = 1;
    const editing = (node) => {
      const el = node && node.nodeType === 1 ? node : (node && node.parentElement);
      return !!(el && el.closest && el.closest("input,textarea,select,[contenteditable]"));
    };
    const readInline = (el) => ({
      us: el.style.getPropertyValue("user-select"),
      usP: el.style.getPropertyPriority("user-select"),
      wus: el.style.getPropertyValue("-webkit-user-select"),
      wusP: el.style.getPropertyPriority("-webkit-user-select"),
      tc: el.style.getPropertyValue("-webkit-touch-callout"),
      tcP: el.style.getPropertyPriority("-webkit-touch-callout"),
    });
    const writeInline = (el, s) => {
      const put = (prop, val, pri) => { if (val) el.style.setProperty(prop, val, pri || ""); else el.style.removeProperty(prop); };
      put("user-select", s.us, s.usP);
      put("-webkit-user-select", s.wus, s.wusP);
      put("-webkit-touch-callout", s.tc, s.tcP);
    };
    const lockDoc = () => {
      const el = document.documentElement;
      el.style.setProperty("user-select", "none", "important");
      el.style.setProperty("-webkit-user-select", "none", "important");
      el.style.setProperty("-webkit-touch-callout", "none", "important");
    };
    let press = null, blockNativeUntil = 0, eatClickUntil = 0, eatRoot = null, selectHost = null, bar = null;
    const clearRanges = () => { try { const s = w.getSelection && w.getSelection(); if (s && s.removeAllRanges) s.removeAllRanges(); } catch {} };
    // WebKit shows no edit callout for a selection made from script, so a hold-drag selection gets this one.
    const copyLabel = () => {
      if (window.LT && LT.Lang && LT.Lang.t) return LT.Lang.t("Copy", "拷貝", "拷贝");
      const l = String((navigator.languages && navigator.languages[0]) || navigator.language || "en").toLowerCase();
      if (/^zh-(hant|hk|tw|mo)/.test(l)) return "拷貝";
      return l.startsWith("zh") ? "拷贝" : "Copy";
    };
    const hideBar = () => { if (bar) { bar.remove(); bar = null; } };
    const showBar = () => {
      hideBar();
      const sel = w.getSelection && w.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed || !document.body) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      bar = document.createElement("div");
      bar.setAttribute("data-lt-selbar", "");
      bar.setAttribute("data-lt-hold", "");
      bar.style.cssText = "position:fixed;z-index:2147483646;display:flex;background:#1c1c1e;color:#fff;border-radius:9px;box-shadow:0 6px 18px rgba(0,0,0,.28);font:600 14px -apple-system,system-ui,sans-serif;overflow:hidden;-webkit-user-select:none;user-select:none";
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = copyLabel();
      b.style.cssText = "border:0;background:transparent;color:inherit;font:inherit;padding:9px 16px;cursor:pointer";
      // preventDefault on pointerdown keeps the selection, and on WebKit it also swallows click, so copy on pointerup.
      let copied = false;
      const keep = (e) => { e.preventDefault(); e.stopPropagation(); };
      const copySel = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (copied || !bar) return;
        copied = true;
        const text = String(w.getSelection ? w.getSelection() : "");
        let done = false;
        try { done = document.execCommand("copy"); } catch {}
        if (!done && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
        hideBar();
      };
      b.addEventListener("pointerdown", keep);
      b.addEventListener("mousedown", keep);
      b.addEventListener("pointerup", copySel);
      b.addEventListener("click", copySel);
      bar.appendChild(b);
      document.body.appendChild(bar);
      const vw = w.innerWidth || document.documentElement.clientWidth || 0;
      const bw = bar.offsetWidth || 80, bh = bar.offsetHeight || 36;
      let top = rect.top - bh - 10;
      if (top < 8) top = rect.bottom + 10;
      const left = Math.max(8, Math.min(vw - bw - 8, rect.left + rect.width / 2 - bw / 2));
      bar.style.top = Math.round(top) + "px";
      bar.style.left = Math.round(left) + "px";
    };
    w.addEventListener("scroll", hideBar, true);
    const clearHost = () => {
      hideBar();
      if (!selectHost) return;
      selectHost.style.removeProperty("user-select");
      selectHost.style.removeProperty("-webkit-user-select");
      selectHost.style.removeProperty("-webkit-touch-callout");
      selectHost = null;
    };
    const selectSpan = (x0, y0, x1, y1) => {
      if (!document.caretRangeFromPoint) return false;
      let a = null, b = null;
      try { a = document.caretRangeFromPoint(x0, y0); } catch {}
      try { b = document.caretRangeFromPoint(x1, y1); } catch {}
      if (!a || !b) return false;
      const sel = w.getSelection && w.getSelection();
      if (!sel || !sel.setBaseAndExtent) return false;
      try { sel.setBaseAndExtent(a.startContainer, a.startOffset, b.startContainer, b.startOffset); } catch { return false; }
      return !sel.isCollapsed;
    };
    const keepSelection = () => {
      const sel = w.getSelection && w.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) return;
      let n = sel.getRangeAt(0).commonAncestorContainer;
      if (!n) return;
      if (n.nodeType !== 1) n = n.parentElement;
      if (!n) return;
      clearHost();
      selectHost = n;
      n.style.setProperty("-webkit-user-select", "text");
      n.style.setProperty("user-select", "text");
      n.style.setProperty("-webkit-touch-callout", "default");
    };
    const pointOf = (e) => {
      if (typeof e.clientX === "number" && (e.clientX || e.clientY || e.type === "pointermove")) return { x: e.clientX, y: e.clientY };
      const t = e.touches && e.touches[0];
      return t ? { x: t.clientX, y: t.clientY } : null;
    };
    const endPress = (e, cancelled) => {
      if (!press) return;
      if (e && e.pointerId != null && e.pointerId !== press.id) return;
      const p = press;
      press = null;
      clearTimeout(p.timer);
      writeInline(document.documentElement, p.saved);
      if (cancelled) { if (p.selecting) clearRanges(); return; }
      if (p.selecting) {
        selectSpan(p.x, p.y, p.x1, p.y1);
        keepSelection();
        setTimeout(showBar, 0);
        eatClickUntil = Date.now() + 700;
        eatRoot = p.target;
        blockNativeUntil = Date.now() + 800;
        return;
      }
      if (!p.armed || p.moved) return;
      blockNativeUntil = Date.now() + 800;
      eatClickUntil = Date.now() + 700;
      eatRoot = p.target;
      const node = p.target && p.target.isConnected ? p.target : document.elementFromPoint(p.x, p.y);
      if (!node) return;
      const ev = new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, view: w, button: 2, buttons: 0,
        clientX: p.x, clientY: p.y,
      });
      node.dispatchEvent(ev);
      if (ev.defaultPrevented) clearRanges();
    };
    document.addEventListener("pointerdown", (e) => {
      if (bar && !(bar.contains && bar.contains(e.target))) hideBar();
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      if (e.button) return;
      if (editing(e.target)) return;
      if (e.target && e.target.closest && e.target.closest("[data-lt-selbar]")) return;
      if (press) endPress(null, true);
      const saved = readInline(document.documentElement);
      lockDoc();
      const target = e.target;
      press = {
        id: e.pointerId, x: e.clientX, y: e.clientY, target, saved,
        armed: false, moved: false, selecting: false, claimed: false,
        holdEl: !!(target && target.closest && target.closest("[data-lt-hold]")),
        x1: e.clientX, y1: e.clientY, timer: 0,
      };
      press.timer = setTimeout(() => {
        if (!press || press.target !== target) return;
        press.armed = true;
        try { if (navigator.vibrate) navigator.vibrate(8); } catch {}
      }, HOLD_MS);
    }, true);
    const onMove = (e) => {
      if (!press) return;
      if (e.type === "pointermove" && (press.viaTouch || (e.pointerId != null && e.pointerId !== press.id))) return;
      if (e.defaultPrevented) press.claimed = true;
      const pt = pointOf(e);
      if (!pt) return;
      const dist = Math.hypot(pt.x - press.x, pt.y - press.y);
      if (dist <= HOLD_SLOP) return;
      if (!press.armed) {
        clearTimeout(press.timer);
        press.timer = 0;
        press.moved = true;
        return;
      }
      press.moved = true;
      press.x1 = pt.x;
      press.y1 = pt.y;
      if (press.claimed || press.holdEl) {
        if (press.selecting) { press.selecting = false; clearRanges(); }
        return;
      }
      press.selecting = true;
      if (e.cancelable) e.preventDefault();
      selectSpan(press.x, press.y, pt.x, pt.y);
    };
    document.addEventListener("pointermove", onMove, false);
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("pointerup", (e) => endPress(e, false), true);
    // WebKit cancels the pointer when its own long-press recognizer wins at the hold mark.
    // The touch stream goes on, so an armed, unmoved press finishes on touchend instead.
    document.addEventListener("pointercancel", (e) => {
      if (press && press.armed && !press.moved && e.pointerId === press.id) { press.viaTouch = true; return; }
      endPress(e, true);
    }, true);
    document.addEventListener("touchend", (e) => { if (press && press.viaTouch) endPress(e, false); }, true);
    document.addEventListener("touchcancel", (e) => { if (press && press.viaTouch) endPress(e, true); }, true);
    document.addEventListener("contextmenu", (e) => {
      if (!e.isTrusted) return;
      // Mouse right-click is already the one menu. Only the touch/pen long-press
      // fires a second, native contextmenu (WebKit and Android Chrome).
      if (e.pointerType === "mouse") return;
      if (press || Date.now() < blockNativeUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    document.addEventListener("click", (e) => {
      if (!eatRoot || Date.now() > eatClickUntil) return;
      const t = e.target;
      if (t !== eatRoot && !(eatRoot.contains && eatRoot.contains(t))) return;
      eatClickUntil = 0;
      eatRoot = null;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    document.addEventListener("selectionchange", () => {
      if (!selectHost) return;
      const s = w.getSelection && w.getSelection();
      if (!s || !s.rangeCount || s.isCollapsed) clearHost();
    });
  }
  installPress();

  /** Canonical three-question identity prompt, identical in wording, hints, eye toggle and Enter-key flow to index.html. */
  const QUESTIONS = [
    {
      label: () => t("Someone you will never forget", "一個你忘不了的人", "一个你忘不了的人"),
      hint: () => t("Or a name of faith, a guardian, any name you hold. Spaces, capitals and symbols make no difference.", "或信仰中的名字、守護者、任何你珍視的名字。空格、大小寫、符號都不影響。", "或信仰中的名字、守护者、任何你珍视的名字。空格、大小写、符号都不影响。"),
      legacy: () => t("In identities made earlier: Father", "較早建立的身份：父親", "较早建立的身份：父亲"),
    },
    {
      label: () => t("Somewhere you will always know", "一個你永遠認得的地方", "一个你永远认得的地方"),
      hint: () => t("Or a memory, a home, a place you hold. Spaces, capitals and symbols make no difference.", "或一段回憶、一個家、任何你認得的地方。空格、大小寫、符號都不影響。", "或一段回忆、一个家、任何你认得的地方。空格、大小写、符号都不影响。"),
      legacy: () => t("In identities made earlier: Mother", "較早建立的身份：母親", "较早建立的身份：母亲"),
    },
    {
      label: () => t("Password", "密碼", "密码"),
      hint: () => t("Exact: every character and capital counts. These three make your key; nobody keeps a copy.", "精確區分每個字元與大小寫。這三個答案即你的鑰匙，沒有人存備份。", "精确区分每个字符与大小写。这三个答案即你的钥匙，没有人存备份。"),
      legacy: () => "",
    },
  ];

  function threeAnswersHtml(opts) {
    ensureStyle();
    const o = opts || {};
    const names = o.names || ["q1", "q2", "q3"];
    const attr = o.attr || "data-f";
    const escH = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const eye = `<button type="button" class="lt-q-eye" data-q-eye aria-label="${escH(t("Show", "顯示", "显示"))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/></svg></button>`;
    const fields = QUESTIONS.map((q, i) => {
      const ph = o.legacy ? q.legacy() : "";
      const st = i === 2 ? ' style="padding-right:40px"' : "";
      return `<label class="lt-q"><span>${escH(q.label())}</span><input ${attr}="${escH(names[i])}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"${ph ? ` placeholder="${escH(ph)}"` : ""}${st}><small>${escH(q.hint())}</small>${i === 2 ? eye : ""}</label>`;
    }).join("");
    const again = o.confirmName ? `<label class="lt-q"><span>${escH(QUESTIONS[2].label() + " · " + t("Once more", "再輸入一次", "再输入一次"))}</span><input ${attr}="${escH(o.confirmName)}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"></label>` : "";
    return `<div class="lt-q-wrap" data-q-wrap>${fields}${again}</div>`;
  }

  function wireThreeAnswers(root, onDone) {
    if (!root) return;
    const wrap = root.querySelector("[data-q-wrap]") || root;
    const inputs = [...wrap.querySelectorAll("input")];
    const eye = wrap.querySelector("[data-q-eye]");
    if (eye) {
      eye.onclick = (e) => {
        e.preventDefault();
        const show = inputs.some((x) => x.type === "password");
        for (const x of inputs) x.type = show ? "text" : "password";
        eye.style.color = show ? "var(--lt-accent,#1a73e8)" : "";
      };
    }
    for (const el of inputs) {
      el.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        const next = inputs.find((x) => x !== el && !x.value.trim());
        if (next && el.value.trim()) {
          e.preventDefault();
          e.stopPropagation();
          next.focus();
        } else if (typeof onDone === "function") {
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }
      });
    }
  }

  const ui = {
    ask, prompt, password, confirm, choice, alert, banner, fail,
    answer, ok, cancel, pending, settings, rows, logoImg,
    QUESTIONS, threeAnswersHtml, wireThreeAnswers,
    float: { px: fpx, clamp: fclamp, snap: fsnap, at: fat, nearest: fnearest, bind: fbind },
    press: { holdMs: HOLD_MS },
    get queue() { return pending(); },
  };

  window.LT = Object.assign(window.LT || {}, { ui });
  if (window.LT && LT.registerSource) LT.registerSource("core/ui.js", __lt_core_ui);
})();
