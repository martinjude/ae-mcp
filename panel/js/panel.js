/*
 * AE MCP panel: core.
 *
 * Speaks the same file protocol as the old ScriptUI panel (bridge/requests -> bridge/responses), so the
 * MCP server is unchanged, but the waiting happens here in the panel's Node.js, not in After Effects:
 * the requests folder is watched with fs.watch and After Effects only runs a script when there is a
 * request to execute (one evalScript per command). Nothing polls After Effects on a timer, which keeps
 * the cursor, hover and drags in After Effects smooth (the ScriptUI panel ran a script every 150 ms).
 * CEP timers also survive modal dialogs (saving, Save a Copy, alerts), so the bridge never "pauses".
 *
 * This file also exposes window.AEMCP, used by the other scripts: shared state, the server CLI (run with
 * the user's Node from install.json), events, tabs, the log and toasts. mascot.js draws Bit from the
 * "mood" events render() emits.
 */
(function () {
  "use strict";

  var PROTOCOL = 1;
  var HEARTBEAT_MS = 1000;
  var CLIENT_FRESH_MS = 10000;
  var SESSION_FRESH_MS = 30 * 60 * 1000;
  var SCAN_FALLBACK_MS = 400;
  var PROJECT_REFRESH_IDLE_MS = 20000;
  var MAX_LOG = 200;

  var cep = window.__adobe_cep__;
  var nodeRequire = window.require || (window.cep_node && window.cep_node.require);
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    running: false,
    error: null,
    startedAt: null,
    processed: 0,
    errors: 0,
    busy: null,
    queue: [],
    clients: [],
    sessions: [],
    lastCommandAt: null,
    engineVersion: null,
    lastError: null,
    lastDone: null,
    project: { name: null, path: null, dirty: false, comp: null },
    hostVersion: "?",
    language: null,
    panelVersion: "?",
    testing: false,
    tab: "studio",
    pty: null,
    mascot: null,
    flash: null,
  };

  var listeners = {};
  function on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); }
  function emit(ev, data) {
    var l = listeners[ev] || [];
    for (var i = 0; i < l.length; i++) { try { l[i](data); } catch (e) { console.error(e); } }
  }

  /* ------------------------------------------------------------------ environment */

  if (!nodeRequire) {
    fatal("Node.js is not available in this panel. Reinstall it with `ae-mcp install`.");
    return;
  }
  var fs = nodeRequire("fs");
  var path = nodeRequire("path");
  var os = nodeRequire("os");
  var childProcess = nodeRequire("child_process");
  var proc = typeof process !== "undefined" ? process : nodeRequire("process");

  var ROOT = proc.env.AEMCP_HOME ||
    (proc.platform === "win32" ? path.join(proc.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "ae-mcp")
      : path.join(os.homedir(), "Library", "Application Support", "ae-mcp"));
  var BRIDGE = path.join(ROOT, "bridge");
  var REQ = path.join(BRIDGE, "requests");
  var RES = path.join(BRIDGE, "responses");
  var SERVERS_DIR = path.join(BRIDGE, "servers");
  var SESSIONS_DIR = path.join(BRIDGE, "sessions");
  var ENGINE_DIR = path.join(BRIDGE, "engine");
  var PANEL_FILE = path.join(BRIDGE, "panel.json");
  var INSTALL_FILE = path.join(ROOT, "install.json");

  /* panel errors go to <ae-mcp folder>/panel-errors.log (shown by `ae-mcp doctor`) */
  window.addEventListener("error", function (e) {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.appendFileSync(path.join(ROOT, "panel-errors.log"), new Date().toISOString() + " " + (e.message || e) + " (" + (e.filename || "").split("/").pop() + ":" + e.lineno + ")\n");
    } catch (x) { /* ignore */ }
  });

  var panelDir = (function () {
    var p = decodeURIComponent(window.location.pathname);
    if (proc.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return path.dirname(p);
  })();

  try {
    var mf = fs.readFileSync(path.join(panelDir, "CSXS", "manifest.xml"), "utf8");
    var mv = mf.match(/ExtensionBundleVersion="([^"]+)"/);
    if (mv) state.panelVersion = mv[1];
  } catch (e) { /* keep "?" */ }

  try {
    var env = JSON.parse(cep.getHostEnvironment());
    state.hostVersion = env.appVersion || "?";
    state.language = env.appLocale || null;
    applyTheme(env.appSkinInfo);
  } catch (e) { /* not in a host */ }
  if (cep) {
    cep.addEventListener("com.adobe.csxs.events.ThemeColorChanged", function () {
      try { applyTheme(JSON.parse(cep.getHostEnvironment()).appSkinInfo); emit("theme"); } catch (e) { /* ignore */ }
    });
  }

  /* The panel keeps its own palette (panel.css); After Effects' UI brightness only picks dark or light. */
  function applyTheme(skin) {
    if (!skin || !skin.panelBackgroundColor) return;
    var c = skin.panelBackgroundColor.color;
    var lum = (0.299 * c.red + 0.587 * c.green + 0.114 * c.blue) / 255;
    document.documentElement.classList.toggle("light", lum > 0.55);
  }

  /* Keep the keys After Effects would otherwise take (Tab, arrows, Esc, Delete, Space...) while the panel has focus. */
  (function registerKeys() {
    if (!cep || !cep.registerKeyEventsInterest) return;
    var keys = [], i, mods = [{}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { ctrlKey: true, shiftKey: true }];
    var codes = [];
    if (proc.platform === "darwin") { for (i = 0; i <= 126; i++) codes.push(i); }
    else { for (i = 8; i <= 222; i++) codes.push(i); }
    for (i = 0; i < codes.length; i++) {
      for (var m = 0; m < mods.length; m++) {
        var k = { keyCode: codes[i] };
        for (var p in mods[m]) if (mods[m].hasOwnProperty(p)) k[p] = mods[m][p];
        keys.push(k);
      }
    }
    var cmd = proc.platform === "darwin" ? [0, 8, 9, 7, 40] : [65, 67, 86, 88, 75]; /* A C V X K with Cmd/Ctrl */
    for (i = 0; i < cmd.length; i++) keys.push(proc.platform === "darwin" ? { keyCode: cmd[i], metaKey: true } : { keyCode: cmd[i], ctrlKey: true });
    try { cep.registerKeyEventsInterest(JSON.stringify(keys)); } catch (e) { /* older CEP */ }
  })();

  /* ------------------------------------------------------------------ server CLI */

  function readInstall() {
    try { return JSON.parse(fs.readFileSync(INSTALL_FILE, "utf8")); } catch (e) { return null; }
  }

  /** Where node and the server are: install.json, else the repo this panel is linked from. */
  function serverInfo() {
    var info = readInstall() || {};
    var serverPath = info.serverPath, nodePath = info.nodePath;
    if (!serverPath || !fs.existsSync(serverPath)) {
      try { serverPath = path.join(fs.realpathSync(panelDir), "..", "dist", "index.js"); } catch (e) { serverPath = null; }
    }
    if (!nodePath || !fs.existsSync(nodePath)) {
      var cands = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];
      nodePath = null;
      for (var i = 0; i < cands.length; i++) if (fs.existsSync(cands[i])) { nodePath = cands[i]; break; }
    }
    return { nodePath: nodePath, serverPath: serverPath && fs.existsSync(serverPath) ? serverPath : null, features: info.features || [] };
  }

  function childEnv() {
    var e = {};
    for (var k in proc.env) if (proc.env.hasOwnProperty(k)) e[k] = proc.env[k];
    var extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".local", "bin"), path.join(os.homedir(), ".claude", "local"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
    var si = serverInfo();
    if (si.nodePath) extra.unshift(path.dirname(si.nodePath));
    e.PATH = (e.PATH ? e.PATH + path.delimiter : "") + extra.join(path.delimiter);
    if (!e.LANG && !e.LC_ALL) e.LANG = "en_US.UTF-8";
    delete e.ELECTRON_RUN_AS_NODE;
    return e;
  }

  /**
   * Run `ae-mcp <args>` with the user's Node. cb(err, stdout, json): json is the parsed stdout when it
   * is JSON. Asynchronous, so the bridge keeps serving the CLI's own After Effects calls meanwhile.
   */
  function cli(args, cb) {
    var si = serverInfo();
    if (!si.nodePath || !si.serverPath) {
      var msg = "Can't find Node or the ae-mcp server. Run `node dist/index.js install` in the ae-mcp folder.";
      if (cb) setTimeout(function () { cb(new Error(msg), "", null); }, 0);
      return null;
    }
    var out = "", err = "";
    var child;
    try {
      child = childProcess.spawn(si.nodePath, [si.serverPath].concat(args), { cwd: path.dirname(si.serverPath), env: childEnv() });
    } catch (e) {
      if (cb) cb(e, "", null);
      return null;
    }
    child.stdout.on("data", function (d) { out += d; });
    child.stderr.on("data", function (d) { err += d; });
    child.on("error", function (e) { if (cb) { cb(e, out, null); cb = null; } });
    child.on("close", function (code) {
      if (!cb) return;
      var json = null;
      try { json = JSON.parse(out); } catch (e) { /* not JSON */ }
      cb(code === 0 || json ? null : new Error((err || out || "exit code " + code).trim().split("\n").slice(-3).join(" ")), out, json);
      cb = null;
    });
    return child;
  }

  function openPath(p) {
    try { childProcess.spawn(proc.platform === "win32" ? "explorer" : "open", [p], { detached: true, stdio: "ignore" }).unref(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ ExtendScript queue */

  /** A string literal ExtendScript can read: JSON quoting, every non-ASCII character escaped. */
  function esLiteral(s) {
    return JSON.stringify(String(s)).replace(/[\u007f-\uffff]/g, function (c) { return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4); });
  }

  /* Jobs run one at a time: After Effects' scripting engine is single-threaded anyway. */
  function enqueue(job) {
    state.queue.push(job);
    pump();
  }

  function pump() {
    if (state.busy || !state.queue.length) return;
    var job = state.queue.shift();
    var started = Date.now();
    state.busy = { command: job.command, label: job.label || job.command, kind: job.kind || "edit", since: started, internal: !!job.internal };
    if (!job.internal) { heartbeat(); render(); emit("busy", state.busy); }
    if (!cep) { finish("EvalScript error."); return; }
    cep.evalScript(job.script, finish);
    function finish(raw) {
      state.busy = null;
      try { job.done(raw, Date.now() - started); } catch (e) { console.error(e); }
      pump();
    }
  }

  /* ------------------------------------------------------------------ bridge (file protocol) */

  function engineScript(version, command, argsJson) {
    var file = path.join(ENGINE_DIR, version + ".jsx");
    var fail = function (code, msgExpr) {
      return "'{\"ok\":false,\"error\":{\"code\":\"" + code + "\",\"message\":\"' + " + msgExpr + " + '\"}}'";
    };
    var clean = "String(x).replace(/[\\\\\"]/g, '\\\\$&').replace(/[\\r\\n\\t]/g, ' ')";
    return "(function(){var G=$.global,V=" + esLiteral(version) + ";" +
      "try{if(!G.AEMCPLib||G.AEMCPLib.version!==V){var f=new File(" + esLiteral(file) + ");" +
      "if(!f.exists){var x='Engine '+V+' is not in the bridge folder. Restart the MCP server so it rewrites it.';return " + fail("ENGINE_MISSING", clean) + ";}" +
      "$.evalFile(f);}" +
      "if(!G.AEMCPLib||G.AEMCPLib.version!==V||!G.AEMCPLib.run){var x='Engine '+V+' did not load.';return " + fail("ENGINE_LOAD_FAILED", clean) + ";}" +
      "return G.AEMCPLib.run(" + esLiteral(command) + "," + esLiteral(argsJson) + ");" +
      "}catch(e){var x=(e&&e.message?e.message:String(e))+(e&&e.line?' (line '+e.line+')':'');return " + fail("ENGINE_LOAD_FAILED", clean) + ";}})()";
  }

  function writeJsonAtomic(file, obj) {
    var tmp = file + "." + proc.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(obj).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029"), "utf8");
    fs.renameSync(tmp, file);
  }

  function ensureFolders() {
    var dirs = [ROOT, BRIDGE, REQ, RES, SERVERS_DIR, SESSIONS_DIR, ENGINE_DIR];
    for (var i = 0; i < dirs.length; i++) fs.mkdirSync(dirs[i], { recursive: true });
  }

  var claimed = {};
  var scanTimer = null, watcher = null, fallbackTimer = null;

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () { scanTimer = null; scan(); }, 4);
  }

  function scan() {
    if (!state.running) return;
    var files;
    try { files = fs.readdirSync(REQ); } catch (e) { return; }
    files = files.filter(function (f) { return /\.json$/.test(f); }).sort();
    for (var i = 0; i < files.length; i++) claim(files[i]);
  }

  function claim(name) {
    var id = name.replace(/\.json$/, "");
    if (claimed[id]) return;
    var src = path.join(REQ, name), work = path.join(REQ, id + ".work");
    try { fs.renameSync(src, work); } catch (e) { return; } // already claimed by another panel
    claimed[id] = true;
    var req;
    try { req = JSON.parse(fs.readFileSync(work, "utf8").replace(/^﻿/, "")); } catch (e) {
      respond(id, work, null, { ok: false, error: { code: "BAD_REQUEST", message: "Unreadable request: " + e.message } }, 0);
      return;
    }
    var fromPanel = req.client === "ae-mcp CLI"; // the panel's own calls (comments, info) aren't Claude working
    if (!fromPanel) state.lastCommandAt = Date.now();
    if (req.protocol && req.protocol > PROTOCOL) {
      respond(id, work, req, { ok: false, error: { code: "PANEL_OUTDATED", message: "This AE MCP panel (protocol " + PROTOCOL + ") is older than the server (protocol " + req.protocol + ").", hint: "Run `ae-mcp install`, then close and reopen the panel in After Effects." } }, 0);
      return;
    }
    if (!req.engineVersion) {
      respond(id, work, req, { ok: false, error: { code: "NO_ENGINE_VERSION", message: "Request did not name an engine version." } }, 0);
      return;
    }
    var argsJson;
    try { argsJson = JSON.stringify(req.args || {}); } catch (e) { argsJson = "{}"; }
    enqueue({
      command: req.command,
      label: req.label || req.command,
      kind: req.kind || "edit",
      internal: fromPanel,
      script: engineScript(req.engineVersion, req.command, argsJson),
      done: function (raw, ms) {
        var resp;
        try { resp = JSON.parse(raw); } catch (e) {
          resp = { ok: false, error: { code: "AE_ERROR", message: raw === "EvalScript error." ? "After Effects could not run the script (EvalScript error)." : "Unexpected answer from After Effects: " + String(raw).slice(0, 300) } };
        }
        if (resp.project) { setProject(resp.project); delete resp.project; }
        if (resp.ok) state.engineVersion = req.engineVersion;
        respond(id, work, req, resp, ms);
      },
    });
  }

  function respond(id, work, req, resp, ms) {
    resp.id = id;
    if (resp.durationMs === undefined) resp.durationMs = ms;
    try { writeJsonAtomic(path.join(RES, id + ".json"), resp); } catch (e) { addInfo("Can't write the response: " + e.message, true); }
    try { fs.unlinkSync(work); } catch (e) { /* gone */ }
    delete claimed[id];
    state.processed++;
    var label = (req && (req.label || req.command)) || "?";
    var kind = (req && req.kind) || "edit";
    var quiet = req && req.client === "ae-mcp CLI";
    if (!resp.ok) { state.errors++; if (!quiet) state.lastError = Date.now(); }
    if (quiet) { heartbeat(); render(); return; }
    state.lastDone = { kind: kind, label: label, time: Date.now(), ok: resp.ok };
    addEntry(resp.ok ? "ok" : "err", label + (resp.ok ? "" : " — " + (resp.error && resp.error.message || "failed")), resp.durationMs,
      ((req && req.command) || "?") + "\n" + (resp.ok ? "OK" : (resp.error && (resp.error.code + ": " + resp.error.message + (resp.error.hint ? "\n" + resp.error.hint : "")) || "failed")));
    emit("call", { command: req && req.command, label: label, kind: kind, ok: resp.ok, ms: resp.durationMs });
    heartbeat();
    render();
  }

  function start() {
    if (state.running) return;
    state.error = null;
    try { ensureFolders(); } catch (e) { return failStart("Can't create " + BRIDGE + ": " + e.message); }
    // Requests left by a previous session can't be answered any more.
    try {
      var old = fs.readdirSync(REQ);
      for (var i = 0; i < old.length; i++) if (/\.work$/.test(old[i])) fs.unlinkSync(path.join(REQ, old[i]));
    } catch (e) { /* ignore */ }
    state.running = true;
    state.startedAt = Date.now();
    try {
      watcher = fs.watch(REQ, function () { scheduleScan(); });
      watcher.on("error", function () { /* the fallback scan keeps going */ });
    } catch (e) { watcher = null; }
    fallbackTimer = setInterval(scan, SCAN_FALLBACK_MS);
    addInfo("Bridge started (panel " + state.panelVersion + ", After Effects " + state.hostVersion + ")");
    heartbeat();
    scan();
    render();
  }

  function failStart(message) {
    state.running = false;
    state.error = message;
    addInfo(message, true);
    render();
  }

  function stop() {
    if (watcher) { try { watcher.close(); } catch (e) { /* ignore */ } }
    watcher = null;
    if (fallbackTimer) clearInterval(fallbackTimer);
    fallbackTimer = null;
    state.running = false;
    addInfo("Bridge stopped");
    heartbeat();
    render();
  }

  /* ------------------------------------------------------------------ heartbeat + shared files */

  function heartbeat(closing) {
    try {
      fs.mkdirSync(BRIDGE, { recursive: true });
      var busy = state.busy && !state.busy.internal ? { command: state.busy.command, label: state.busy.label, since: state.busy.since } : null;
      writeJsonAtomic(PANEL_FILE, {
        protocol: PROTOCOL,
        host: "cep",
        panelVersion: state.panelVersion,
        aeVersion: state.hostVersion,
        language: state.language,
        engineVersion: state.engineVersion,
        running: state.running && !closing,
        closed: !!closing,
        time: Date.now(),
        startedAt: state.startedAt,
        processed: state.processed,
        errors: state.errors,
        busy: busy,
        queued: state.queue.length,
        project: state.project.name,
        projectPath: state.project.path,
        comp: state.project.comp,
        appPath: null,
      });
    } catch (e) {
      if (!state.error) { state.error = "Can't write " + PANEL_FILE + ": " + e.message; render(); }
    }
  }

  function readJsonDir(dir, maxAge) {
    var out = [];
    try {
      var files = fs.readdirSync(dir);
      for (var i = 0; i < files.length; i++) {
        if (!/\.json$/.test(files[i])) continue;
        try {
          var info = JSON.parse(fs.readFileSync(path.join(dir, files[i]), "utf8"));
          if (Date.now() - info.time < maxAge) out.push(info);
        } catch (e) { /* being written */ }
      }
    } catch (e) { /* folder not created yet */ }
    return out;
  }

  function readClients() {
    // one-shot CLI calls (comments, info...) are not clients
    state.clients = readJsonDir(SERVERS_DIR, CLIENT_FRESH_MS).filter(function (c) { return c.client !== "ae-mcp CLI"; });
    var prev = state.sessions;
    state.sessions = readJsonDir(SESSIONS_DIR, 12 * 60 * 60 * 1000);
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      for (var j = 0; j < prev.length; j++) {
        if (prev[j].session !== s.session) continue;
        if (prev[j].state !== "idle" && s.state === "idle") emit("turnDone", s);
        if (prev[j].state !== "waiting" && s.state === "waiting") emit("needsYou", s);
      }
    }
  }

  /* ------------------------------------------------------------------ the open project */

  function setProject(p) {
    if (!p) return;
    var prevKey = (state.project.name || "") + "|" + (state.project.path || "");
    state.project = { name: p.name || null, path: p.path || null, dirty: !!p.dirty, comp: p.comp || null };
    state.projectAt = Date.now();
    var key = (state.project.name || "") + "|" + (state.project.path || "");
    if (key !== prevKey) emit("project", state.project);
  }

  /* No engine needed: a few properties, separated by \u0001. */
  var PROJECT_INFO = "(function(){try{var p=app.project;if(!p)return '';var a=p.activeItem;" +
    "return (p.file?File.decode(p.file.name):'Untitled Project')+'\\u0001'+(p.file?p.file.fsName:'')+'\\u0001'+(p.dirty?1:0)+'\\u0001'+((a&&a instanceof CompItem)?a.name:'');" +
    "}catch(e){return '';}})()";

  var projectPending = false;
  /** Ask After Effects which project is open. Only on demand (focus, hover, tab switch), never in a tight loop. */
  function refreshProject(force) {
    if (projectPending || !cep) return;
    if (!force && Date.now() - (state.projectAt || 0) < 2500) return;
    if (!force && (state.busy || state.queue.length)) return;
    projectPending = true;
    enqueue({
      command: "__project", internal: true, script: PROJECT_INFO,
      done: function (r) {
        projectPending = false;
        if (typeof r !== "string" || r === "EvalScript error.") return;
        var parts = r ? r.split("\u0001") : [];
        setProject({ name: parts[0] || null, path: parts[1] || null, dirty: parts[2] === "1", comp: parts[3] || null });
        render();
      },
    });
  }

  /* ------------------------------------------------------------------ UI */

  function fatal(message) {
    var f = function () { show("bad", "Not working", message); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", f);
    else f();
  }

  function show(kind, title, subtitle) {
    $("dot").className = "dot " + kind;
    $("title").textContent = title;
    $("subtitle").textContent = subtitle || "";
    $("subtitle").title = subtitle || "";
  }

  function ago(t) {
    if (!t) return "never";
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 5) return "just now";
    if (s < 60) return s + "s ago";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    return Math.round(s / 3600) + " h ago";
  }

  function dur(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60 < 10 ? "0" : "") + (s % 60) + "s";
  }

  function clientNames() {
    var names = [];
    for (var i = 0; i < state.clients.length; i++) if (names.indexOf(state.clients[i].client) < 0) names.push(state.clients[i].client);
    return names;
  }

  function hasHooks() {
    var now = Date.now();
    for (var i = 0; i < state.sessions.length; i++) if (now - state.sessions[i].time < SESSION_FRESH_MS) return true;
    return false;
  }

  /*
   * What Bit does (m), the activity line in the status card (text, cls) and the workbar under the header
   * (bar): think, plan, inspect, edit, render, alert, done, error, idle (Claude connected) or "" (hidden).
   * m: off | sleep | idle | think | plan | look | edit | render | alert | oops | happy
   */
  function activityView() {
    var now = Date.now(), i, s, sess = null, waiting = null, planning = null, done = null;
    for (i = 0; i < state.sessions.length; i++) {
      s = state.sessions[i];
      if (now - s.time > SESSION_FRESH_MS && s.state !== "idle") continue;
      if (s.state === "waiting") waiting = s;
      else if (s.state === "planning") planning = planning || s;
      else if (s.state === "working") sess = sess || s;
      if (s.state === "idle" && s.finishedAt && now - s.finishedAt < 6000) done = s;
    }
    if (!state.running) return { m: "off", text: "", bar: "" };
    if (state.error) return { m: "oops", text: "Something's wrong (see Connection)", cls: "alert", bar: "error" };
    if (waiting) return { m: "alert", text: "Needs you: " + (waiting.message || "answer in the Claude tab"), cls: "alert", bar: "alert" };
    if (state.lastError && now - state.lastError < 4000) return { m: "oops", text: "Oops, a command failed (Claude will retry)", cls: "alert", bar: "error" };
    var job = state.busy && !state.busy.internal ? state.busy : state.lastDone && now - state.lastDone.time < 1500 ? state.lastDone : null;
    if (job) {
      var k = job.kind === "inspect" ? "inspect" : job.kind === "render" ? "render" : "edit";
      return { m: k === "inspect" ? "look" : k, text: (job.label || "") + "…", bar: k, label: job.label };
    }
    if (planning) return { m: "plan", text: "Planning… " + dur(now - (planning.turnStartedAt || planning.since)), cls: "plan", bar: "plan" };
    if (sess) return { m: "think", text: "Thinking… " + dur(now - (sess.turnStartedAt || sess.since)), bar: "think" };
    if (!hasHooks() && state.lastCommandAt && now - state.lastCommandAt < 20000) return { m: "think", text: "Claude is working…", bar: "think" };
    if (done) return { m: "happy", text: "Done! Your turn.", cls: "done", bar: "done" };
    if (!clientNames().length && !state.pty) return { m: "sleep", text: "", bar: "" };
    return { m: "idle", text: "", bar: "idle" };
  }

  /* A short message in the status card's activity line (Bit's target lock flashes TARGET ACQUIRED). */
  function flashStatus(text, ms) {
    state.flash = text ? { text: String(text), until: Date.now() + (ms || 1200) } : null;
    render();
    if (text) setTimeout(render, (ms || 1200) + 20);
  }

  function render() {
    var names = clientNames();
    var proj = state.project.name ? state.project.name + (state.project.path ? "" : " (unsaved)") : "no project";
    var where = proj + (state.project.comp ? " · " + state.project.comp : "");
    if (state.error) show("bad", "Error", state.error);
    else if (!state.running) show("", "Stopped", "Click Start (Studio > Connection) to accept MCP connections.");
    else if (names.length) show(state.busy && !state.busy.internal ? "busy" : "ok", "Connected", names.join(", ") + " · " + where);
    else if (state.pty) show("ok", "Ready", "Claude is running in " + path.basename(state.pty.cwd || "") + " (Claude tab) · " + where);
    else show("wait", "Ready", (state.project.name ? proj + " · " : "") + "start Claude in the Claude tab.");

    var av = activityView();
    state.view = av;
    var flash = state.flash && state.flash.until > Date.now() ? state.flash : null;
    if (!flash) state.flash = null;
    var act = $("activity");
    var text = flash ? flash.text : av.text;
    if (act.textContent !== text) { act.textContent = text; act.title = text; }
    act.className = "activity" + (flash ? " flash" : av.cls ? " " + av.cls : "");
    $("status-card").classList.toggle("flash", !!flash);
    /* restarting the class would restart the animation: only touch it when the state changes */
    var bar = "workbar" + (av.bar ? " " + av.bar : "");
    if ($("workbar").className !== bar) $("workbar").className = bar;
    if (state.mascot !== av.m) {
      var prev = state.mascot;
      state.mascot = av.m;
      emit("mood", { m: av.m, prev: prev });
    }

    $("toggle").textContent = state.running ? "Stop" : "Start";
    $("test").disabled = !cep || state.testing;
    $("conn-sub").textContent = state.running ? "file bridge · " + (names.length ? names.length + " client(s)" : "waiting for a client") : "stopped";

    var rows = [
      ["After Effects", state.hostVersion + (state.language ? " (" + state.language + ")" : "")],
      ["Project", state.project.name ? proj + (state.project.dirty ? " · unsaved changes" : "") : "–"],
      ["Clients", names.length ? names.join(", ") + (state.clients.length > 1 ? " (" + state.clients.length + " servers)" : "") : "none"],
      ["Commands", state.processed + (state.errors ? " (" + state.errors + " errors)" : "") + (state.lastCommandAt ? " · last " + ago(state.lastCommandAt) : "")],
      ["Engine", state.engineVersion || "loads on the first command"],
      ["Panel", "v" + state.panelVersion + " (CEP, file bridge)"],
    ];
    var dl = $("details");
    dl.innerHTML = "";
    for (var i = 0; i < rows.length; i++) {
      var dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = rows[i][0];
      dd.textContent = rows[i][1];
      dd.title = rows[i][1];
      dl.appendChild(dt);
      dl.appendChild(dd);
    }
    emit("render", av);
  }

  function time() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  function addEntry(cls, text, ms, title) {
    var li = document.createElement("li");
    li.className = cls;
    var t = document.createElement("span"); t.className = "t"; t.textContent = time();
    var c = document.createElement("span"); c.className = "c"; c.textContent = text;
    li.appendChild(t);
    li.appendChild(c);
    if (ms !== null && ms !== undefined) { var m = document.createElement("span"); m.className = "ms"; m.textContent = ms + " ms"; li.appendChild(m); }
    if (title) li.title = title;
    var log = $("log");
    log.insertBefore(li, log.firstChild);
    while (log.children.length > MAX_LOG) log.removeChild(log.lastChild);
  }

  function addInfo(text, isError) { addEntry(isError ? "err" : "info", text, null, text); }

  var toastTimer = null;
  function toast(text, bad) {
    var t = $("toast");
    t.textContent = text;
    t.className = "toast" + (bad ? " bad" : "");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 3200);
  }
  $("toast").addEventListener("click", function () { $("toast").hidden = true; });

  function copyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok && proc.platform === "darwin") {
      try { var p = childProcess.spawn("pbcopy"); p.stdin.end(text); ok = true; } catch (e2) { ok = false; }
    }
    return ok;
  }

  /* ------------------------------------------------------------------ tabs */

  function showTab(name) {
    if (name !== "studio" && name !== "claude" && name !== "comments") name = "studio"; /* "mcp" before 0.6 */
    state.tab = name;
    var btns = document.querySelectorAll(".tab-btn"), pages = document.querySelectorAll(".tab-page"), i;
    for (i = 0; i < btns.length; i++) btns[i].classList.toggle("active", btns[i].getAttribute("data-tab") === name);
    for (i = 0; i < pages.length; i++) pages[i].classList.toggle("active", pages[i].id === "tab-" + name);
    pref("tab", name);
    emit("tab", name);
  }
  var tabBtns = document.querySelectorAll(".tab-btn");
  for (var ti = 0; ti < tabBtns.length; ti++) {
    tabBtns[ti].addEventListener("click", function (e) { showTab(e.currentTarget.getAttribute("data-tab")); });
  }

  /* ------------------------------------------------------------------ preferences */

  function pref(key, value) {
    try {
      if (value === undefined) return localStorage.getItem("aemcp." + key);
      localStorage.setItem("aemcp." + key, String(value));
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ------------------------------------------------------------------ wiring */

  $("toggle").addEventListener("click", function () { if (state.running) stop(); else start(); });
  $("clear").addEventListener("click", function () { $("log").innerHTML = ""; });
  $("autostart").checked = pref("autostart") !== "0";
  $("autostart").addEventListener("change", function (e) { pref("autostart", e.target.checked ? "1" : "0"); });
  $("animate").checked = pref("animate") !== "0";
  document.body.classList.toggle("no-anim", !$("animate").checked);
  $("animate").addEventListener("change", function (e) {
    pref("animate", e.target.checked ? "1" : "0");
    document.body.classList.toggle("no-anim", !e.target.checked);
    emit("animate", e.target.checked);
  });
  $("copy").addEventListener("click", function () {
    var si = serverInfo();
    var cmd = 'node "' + (si.serverPath || path.join(panelDir, "..", "dist", "index.js")) + '" link';
    addInfo(copyText(cmd) ? "Copied: " + cmd : "Run in a terminal: " + cmd);
    toast("Copied. Run it in a terminal to register After Effects with Claude Code everywhere.");
  });
  $("test").addEventListener("click", function () {
    state.testing = true;
    render();
    var t0 = Date.now();
    enqueue({
      command: "__test", internal: true,
      script: "app.version + '|' + (app.project ? app.project.numItems : 0)",
      done: function (r) {
        state.testing = false;
        var parts = typeof r === "string" ? r.split("|") : null;
        if (parts && parts.length === 2) addInfo("Test OK: After Effects " + parts[0] + ", " + parts[1] + " project item(s), " + (Date.now() - t0) + " ms round trip");
        else addInfo("Test failed: " + (r || "no answer"), true);
        render();
      },
    });
  });

  /* Refresh what we know about the project when the user comes to the panel (cheap, on demand). */
  document.addEventListener("mouseenter", function () { refreshProject(false); });
  window.addEventListener("focus", function () { refreshProject(false); });
  on("tab", function () { refreshProject(false); });

  window.addEventListener("beforeunload", function () {
    if (watcher) { try { watcher.close(); } catch (e) { /* ignore */ } }
    heartbeat(true);
    emit("unload");
  });

  window.AEMCP = {
    state: state, fs: fs, path: path, os: os, proc: proc, childProcess: childProcess, nodeRequire: nodeRequire,
    ROOT: ROOT, BRIDGE: BRIDGE, panelDir: panelDir, $: $,
    on: on, emit: emit, cli: cli, serverInfo: serverInfo, childEnv: childEnv, openPath: openPath,
    enqueue: enqueue, esLiteral: esLiteral, render: render, toast: toast, addInfo: addInfo, copyText: copyText,
    showTab: showTab, pref: pref, dur: dur, ago: ago, refreshProject: refreshProject, activityView: activityView,
    flashStatus: flashStatus, animate: function () { return $("animate").checked; },
  };

  setInterval(function () {
    readClients();
    heartbeat();
    render();
    emit("tick");
    // Fallback so the project name doesn't go stale while nobody touches the panel (one tiny script, rarely).
    if (state.running && !document.hidden && Date.now() - (state.projectAt || 0) > PROJECT_REFRESH_IDLE_MS) refreshProject(false);
  }, HEARTBEAT_MS);

  /* other scripts (console, agent, comments, mascot) register their listeners first, then we start */
  function boot() {
    readClients();
    if (pref("autostart") !== "0") start();
    else { heartbeat(); render(); }
    refreshProject(true);
    showTab(pref("tab") || "studio");
    emit("ready");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);
})();
