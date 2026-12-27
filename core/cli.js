// core/cli.js — DevConsole + future Node CLI. Paths use "/"; mutations go through PathDB
// (blob + signed ledger.claim) — same trust path as Desktop. Ask answers live in LT.ui
// (lt.a / ok / cancel); this module is the action surface, not a second dialog layer.
(function __lt_core_cli(){
  function segs(p, cwd) {
    if (Array.isArray(p)) return p.filter(Boolean);
    const s = String(p == null ? "" : p).trim();
    if (!s || s === "/") return [];
    if (s.startsWith("/")) return s.split("/").filter(Boolean);
    const base = cwd || [];
    const parts = s.split("/").filter(Boolean);
    const out = base.slice();
    for (const part of parts) {
      if (part === ".") continue;
      if (part === "..") { out.pop(); continue; }
      out.push(part);
    }
    return out;
  }
  function show(path) { return "/" + (Array.isArray(path) ? path : segs(path)).join("/"); }

  function makeApi(kernel) {
    const state = { cwd: [] };
    const api = {
      get cwd() { return state.cwd.slice(); },
      get kernel() { return kernel; },
      help() {
        const lines = [
          "lt.pwd()  lt.cd(\"/contact\")  lt.ls()",
          "  await lt.mkdir(\"contact/note\")",
          "  await lt.write(\"contact/note.txt\", \"hi\")  lt.cat(\"contact/note.txt\")",
          "  await lt.read(\"contact/note.txt\", { view:\"own\" })",
          "  await lt.read(\"contact/note.txt\", { view:\"signer\", signers:{ tags:[\"vip\"] } })",
          "  await lt.rm(\"contact/note.txt\")  await lt.rm(\"contact/box\", { tree:true })",
          "  await lt.rmtree(\"contact/box\")  await lt.unsign(\"contact/note.txt\")",
          "  await lt.app(\"ops\")",
          "  await lt.call(\"ops.status\")  lt.svc()",
          "  await lt(\"mkdir contact/x\")",
          "  lt.asks()  lt.a(v)  lt.ok()  lt.cancel()",
          "",
          "Paths: /segs · PathDB + claim",
          "lt.asks() for pending UI",
        ];
        console.log(lines.join("\n"));
        return lines.join("\n");
      },
      pwd() { const p = show(state.cwd); console.log(p); return p; },
      cd(path) {
        state.cwd = segs(path == null || path === "" ? "/" : path, state.cwd);
        return api.pwd();
      },
      async app(name) {
        const n = String(name || "").trim();
        if (!n) throw new Error('usage: lt.app("ops")');
        const path = ["hub", n];
        if (kernel.openTab) await kernel.openTab(path, { title: n });
        else {
          const root = document.getElementById("root") || document.body;
          await kernel.run(path, root, path);
        }
        console.log("app", n);
        return n;
      },
      async ls(path) {
        const p = segs(path == null ? "" : path, state.cwd);
        const entries = await kernel.listStandard(p);
        const rows = entries.map((e) => ({
          name: e.name,
          kind: e.isDir ? "dir" : "file",
          votes: e.verdict ? e.verdict.votes : 0,
        }));
        console.table(rows);
        return rows;
      },
      async mkdir(path) {
        const p = segs(path, state.cwd);
        if (!p.length) throw new Error("mkdir needs a path");
        await kernel.db.mkdir(p);
        console.log("mkdir", show(p));
        return show(p);
      },
      async write(path, text) {
        const p = segs(path, state.cwd);
        await kernel.db.writeText(p, text == null ? "" : String(text));
        console.log("write", show(p), String(text == null ? "" : text).length + "b");
        return show(p);
      },
      async cat(path) {
        const p = segs(path, state.cwd);
        const t = await kernel.db.resolveText(p);
        if (t === undefined) { console.warn("missing", show(p)); return null; }
        console.log(t);
        return t;
      },
      async read(path, opts) {
        const p = segs(path, state.cwd);
        const o = opts && typeof opts === "object" ? opts : {};
        const view = await kernel.db.view(p, o);
        const out = {
          path: show(p),
          opts: o,
          verdict: view.verdict || null,
          text: view.bytes == null ? null : LT.U.text(view.bytes),
        };
        console.log(out);
        return out;
      },
      async rm(path, opts) {
        const p = segs(path, state.cwd);
        const o = opts && typeof opts === "object" ? opts : {};
        const r = await kernel.db.remove(p, o);
        console.log("rm", show(p), o.tree ? "(tree)" : "");
        return r != null ? r : show(p);
      },
      async rmtree(path) {
        return api.rm(path, { tree: true });
      },
      async unsign(path, opts) {
        return api.rm(path, opts && typeof opts === "object" ? opts : {});
      },
      async mv(from, to) {
        const a = segs(from, state.cwd);
        const b = segs(to, state.cwd);
        const bytes = await kernel.db.resolve(a);
        if (bytes === undefined) throw new Error("no data at " + show(a));
        const meta = await kernel.db.meta(a);
        await kernel.db.write(b, bytes, meta || null);
        await kernel.db.remove(a);
        console.log("mv", show(a), "->", show(b));
        return show(b);
      },
      async endorse(path) {
        const p = segs(path, state.cwd);
        const v = await kernel.db.verdict(p);
        if (!v || !v.hash) throw new Error("nothing to endorse at " + show(p));
        await kernel.db.endorse(p, v.hash, v.meta || "");
        console.log("endorse", show(p), v.hash.slice(0, 12) + "…");
        return show(p);
      },
      async info(path) {
        const p = segs(path, state.cwd);
        const out = await kernel.db.inspect(p);
        console.log(out);
        return out;
      },
      whoami() {
        const out = { traceid: kernel.id.traceid, pub: kernel.id.pubHex };
        console.log(out);
        return out;
      },
      svc() {
        const out = kernel.svcList ? kernel.svcList() : {};
        console.log(out);
        return out;
      },
      async call(ref, params) {
        if (!kernel.call) throw new Error("kernel.call missing");
        const out = await kernel.call(ref, params);
        console.log(out);
        return out;
      },
    };

    async function exec(line) {
      const raw = String(line || "").trim();
      if (!raw) return null;
      const m = raw.match(/^(\S+)(?:\s+(.*))?$/s);
      const cmd = m[1];
      const rest = (m[2] || "").trim();
      const arg0 = () => {
        if (!rest) return "";
        if (rest.startsWith('"') || rest.startsWith("'")) {
          const q = rest[0];
          const end = rest.indexOf(q, 1);
          if (end > 0) return rest.slice(1, end);
        }
        return rest.split(/\s+/)[0];
      };
      const argRestAfterPath = () => {
        if (!rest) return "";
        if (rest.startsWith('"') || rest.startsWith("'")) {
          const q = rest[0];
          const end = rest.indexOf(q, 1);
          return end > 0 ? rest.slice(end + 1).trim() : "";
        }
        const i = rest.indexOf(" ");
        return i < 0 ? "" : rest.slice(i + 1);
      };
      switch (cmd) {
        case "help": return api.help();
        case "pwd": return api.pwd();
        case "cd": return api.cd(arg0() || "/");
        case "ls": return api.ls(arg0());
        case "mkdir": return api.mkdir(arg0());
        case "write": return api.write(arg0(), argRestAfterPath());
        case "cat": return api.cat(arg0());
        case "read": {
          const p = arg0();
          const restJson = argRestAfterPath();
          return api.read(p, restJson ? JSON.parse(restJson) : {});
        }
        case "rm": {
          const restJson = argRestAfterPath();
          let o = {};
          if (restJson) {
            if (restJson === "-r" || restJson === "tree") o = { tree: true };
            else o = JSON.parse(restJson);
          }
          return api.rm(arg0(), o);
        }
        case "rmtree": return api.rmtree(arg0());
        case "unsign": {
          const restJson = argRestAfterPath();
          let o = {};
          if (restJson) {
            if (restJson === "-r" || restJson === "tree") o = { tree: true };
            else o = JSON.parse(restJson);
          }
          return api.unsign(arg0(), o);
        }
        case "mv": {
          const parts = rest.match(/^(\S+)\s+(\S+)$/);
          if (!parts) throw new Error("usage: mv <from> <to>");
          return api.mv(parts[1], parts[2]);
        }
        case "endorse": return api.endorse(arg0());
        case "info": return api.info(arg0());
        case "whoami": return api.whoami();
        case "svc": return api.svc();
        case "call": return api.call(arg0(), argRestAfterPath() ? JSON.parse(argRestAfterPath()) : undefined);
        case "app": return api.app(arg0());
        case "asks": return LT.ui.pending();
        case "a": return LT.ui.answer(arg0(), argRestAfterPath() === "" ? undefined : argRestAfterPath());
        case "ok": return LT.ui.ok();
        case "cancel": return LT.ui.cancel();
        default: throw new Error("unknown: " + cmd + " — lt.help()");
      }
    }

    const call = (line) => exec(line);
    Object.assign(call, api, { exec });
    return call;
  }

  function attach(kernel) {
    const api = makeApi(kernel);
    window.lt = Object.assign(api, {
      a: LT.ui.answer, answer: LT.ui.answer,
      ok: LT.ui.ok, cancel: LT.ui.cancel,
      asks: LT.ui.pending,
    });
    LT.cli = Object.assign(LT.cli || {}, { attach, detach, makeApi, exec: (line) => api.exec(line), api: window.lt });
    console.info("%c[lt]%c ready — %clt.help()%c · ask: %clt.a / ok / cancel",
      "color:#8bd;font-weight:bold", "", "color:#4c4", "", "color:#fc6");
    return window.lt;
  }

  function detach() {
    const ui = {
      a: LT.ui.answer, answer: LT.ui.answer,
      ok: LT.ui.ok, cancel: LT.ui.cancel,
      asks: LT.ui.pending,
      help() { return "locked"; },
    };
    window.lt = ui;
    LT.cli = Object.assign(LT.cli || {}, { attach, detach, makeApi, api: ui });
  }

  window.LT = Object.assign(window.LT || {}, { cli: { attach, detach, makeApi } });
  if (window.LT && LT.registerSource) LT.registerSource("core/cli.js", __lt_core_cli);
})();
