/* AE MCP Bridge - dockable After Effects panel that connects After Effects to the ae-mcp server.
 *
 * Install: run `ae-mcp setup` (or copy this file into <After Effects>/Scripts/ScriptUI Panels/),
 * restart After Effects, then open Window > AE MCP Bridge.jsx. "Launch" opens an assistant
 * (Claude Code by default) in a terminal, in the project's folder, already connected.
 * Requires Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network".
 *
 * This panel is deliberately thin and version-agnostic. It only moves JSON requests and responses
 * through a folder and shows connection status. All After Effects logic (the "engine") ships with the
 * MCP server and is hot-loaded from the bridge folder, so updating the server updates the AE side
 * without reinstalling this panel. Keep this file ES3 and ASCII-only.
 */
(function (thisObj) {
    var PANEL_VERSION = "0.2.0";
    var PROTOCOL = 1;
    var TICK_MS = 150;
    var HEARTBEAT_MS = 1000;
    var CLIENT_STALE_MS = 10000;
    var MAX_LOG = 80;
    var SETTINGS = "AE MCP Bridge";
    var IS_WIN = $.os.indexOf("Windows") >= 0;
    var ASSISTANTS = [{ id: "claude", label: "Claude Code" }, { id: "custom", label: "Custom command" }];

    var G = $.global;
    if (!G.AEMCP_BRIDGE) G.AEMCP_BRIDGE = { running: false, taskId: null, processed: 0, errors: 0, log: [], lib: null, libVersion: null, clients: [], ui: null };
    var B = G.AEMCP_BRIDGE;
    B.panelVersion = PANEL_VERSION;

    var ROOT = Folder.userData.fsName + "/ae-mcp";
    var BRIDGE = ROOT + "/bridge";
    var REQ = BRIDGE + "/requests";
    var RES = BRIDGE + "/responses";

    /* ------------------------------------------------------------ JSON (ExtendScript has none) */

    function quote(s) {
        return "\"" + s.replace(/[\\"\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, function (c) {
            if (c === "\"") return "\\\"";
            if (c === "\\") return "\\\\";
            if (c === "\n") return "\\n";
            if (c === "\r") return "\\r";
            if (c === "\t") return "\\t";
            return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + "\"";
    }

    function stringify(v, depth) {
        depth = depth || 0;
        if (depth > 60 || v === null || v === undefined) return "null";
        var t = typeof v, i, parts;
        if (t === "number") return isFinite(v) ? String(v) : "null";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "string") return quote(v);
        if (t === "function") return "null";
        if (v instanceof Array) {
            parts = [];
            for (i = 0; i < v.length; i++) parts.push(stringify(v[i], depth + 1));
            return "[" + parts.join(",") + "]";
        }
        parts = [];
        for (var k in v) {
            if (!v.hasOwnProperty(k)) continue;
            var x = v[k];
            if (x === undefined || typeof x === "function") continue;
            parts.push(quote(String(k)) + ":" + stringify(x, depth + 1));
        }
        return "{" + parts.join(",") + "}";
    }

    function parse(s) {
        if (s.charCodeAt(0) === 0xFEFF) s = s.substr(1);
        return eval("(" + s + ")");
    }

    /* ------------------------------------------------------------ files */

    function now() { return new Date().getTime(); }

    function ensureFolder(path) {
        var f = new Folder(path);
        if (!f.exists) f.create();
        return f.exists;
    }

    function ensureFolders() {
        return ensureFolder(ROOT) && ensureFolder(BRIDGE) && ensureFolder(REQ) && ensureFolder(RES) && ensureFolder(BRIDGE + "/servers") && ensureFolder(BRIDGE + "/engine");
    }

    function readText(path) {
        var f = new File(path);
        if (!f.exists) return null;
        f.encoding = "UTF-8";
        if (!f.open("r")) return null;
        var s = f.read();
        f.close();
        return s;
    }

    /* Write via a temp file + rename so readers never see half-written JSON. */
    function writeText(path, s) {
        var dest = new File(path);
        var tmp = new File(path + ".tmp");
        tmp.encoding = "UTF-8";
        tmp.lineFeed = "Unix";
        if (!tmp.open("w")) return false;
        tmp.write(s);
        tmp.close();
        if (dest.exists) dest.remove();
        return tmp.rename(dest.name);
    }

    /* ------------------------------------------------------------ status */

    function projectName() {
        try { return app.project && app.project.file ? File.decode(app.project.file.name) : "Untitled Project"; } catch (e) { return null; }
    }

    function scriptingAllowed() {
        var sections = ["Main Pref Section v2", "Main Pref Section"];
        for (var i = 0; i < sections.length; i++) {
            try {
                if (app.preferences.havePref(sections[i], "Pref_SCRIPTING_FILE_NETWORK_SECURITY")) {
                    return app.preferences.getPrefAsLong(sections[i], "Pref_SCRIPTING_FILE_NETWORK_SECURITY") === 1;
                }
            } catch (e) { /* older versions */ }
        }
        return null;
    }

    function heartbeat(busy) {
        var ok = writeText(BRIDGE + "/panel.json", stringify({
            protocol: PROTOCOL,
            panelVersion: PANEL_VERSION,
            aeVersion: app.version,
            language: (function () { try { return app.isoLanguage; } catch (e) { return null; } })(),
            engineVersion: B.libVersion,
            running: B.running,
            time: now(),
            startedAt: B.startedAt || null,
            processed: B.processed,
            errors: B.errors,
            busy: busy || null,
            project: projectName()
        }));
        B.writeFailed = !ok;
        return ok;
    }

    function readClients() {
        var folder = new Folder(BRIDGE + "/servers");
        if (!folder.exists) return [];
        var files = folder.getFiles("*.json"), out = [], t = now();
        for (var i = 0; i < files.length; i++) {
            try {
                var o = parse(readText(files[i].fsName));
                if (o && t - o.time < CLIENT_STALE_MS) out.push(o);
            } catch (e) { /* partial file; next tick */ }
        }
        return out;
    }

    function log(msg) {
        var d = new Date();
        var ts = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
        B.log.unshift(ts + "  " + msg);
        if (B.log.length > MAX_LOG) B.log.length = MAX_LOG;
        try { if (B.ui) B.ui.logBox.text = B.log.join("\n"); } catch (e) { B.ui = null; }
    }

    /* ------------------------------------------------------------ engine + requests */

    function panelError(code, message, hint) {
        return { aemcp: true, code: code, message: message, hint: hint };
    }

    function formatError(e) {
        if (B.lib) return B.lib.formatError(e);
        if (e && e.aemcp) return { code: e.code, message: e.message, hint: e.hint };
        return { code: "AE_ERROR", message: (e && e.message) ? e.message : String(e), line: e && e.line };
    }

    function ensureEngine(version) {
        if (!version) throw panelError("NO_ENGINE_VERSION", "Request did not name an engine version.");
        if (B.lib && B.libVersion === version) return;
        var f = new File(BRIDGE + "/engine/" + version + ".jsx");
        if (!f.exists) throw panelError("ENGINE_MISSING", "Engine " + version + " is not in the bridge folder.", "Restart the MCP server so it rewrites the engine file.");
        $.evalFile(f);
        if (!G.AEMCPLib || G.AEMCPLib.version !== version) throw panelError("ENGINE_LOAD_FAILED", "Engine " + version + " did not load.");
        B.lib = G.AEMCPLib;
        B.libVersion = version;
        log("Engine " + version + " loaded");
    }

    function byName(a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); }

    function processRequest(file) {
        var id = file.name.replace(/\.json$/, "");
        if (!file.rename(id + ".work")) return; // another After Effects instance claimed it
        var work = new File(REQ + "/" + id + ".work");
        var t0 = now(), req = null, resp;
        try {
            req = parse(readText(work.fsName));
            if (req.protocol && req.protocol > PROTOCOL) {
                throw panelError("PANEL_OUTDATED", "This AE MCP Bridge panel (protocol " + PROTOCOL + ") is older than the server (protocol " + req.protocol + ").",
                    "Run `ae-mcp install` to update the panel, then close and reopen it in After Effects.");
            }
            ensureEngine(req.engineVersion);
            heartbeat({ command: req.command, since: t0 });
            setStatus("busy", "Running " + req.command + "...");
            resp = { id: id, ok: true, result: B.lib.dispatch(req.command, req.args || {}) };
        } catch (e) {
            resp = { id: id, ok: false, error: formatError(e) };
            B.errors++;
        }
        resp.durationMs = now() - t0;
        var json;
        try { json = stringify(resp); } catch (e2) { json = stringify({ id: id, ok: false, error: { code: "SERIALIZE_FAILED", message: String(e2) } }); }
        writeText(RES + "/" + id + ".json", json);
        work.remove();
        B.processed++;
        var cmd = req ? req.command : "?";
        B.last = { command: cmd, ok: resp.ok, ms: resp.durationMs, time: now() };
        log((resp.ok ? "OK   " : "FAIL ") + cmd + " (" + resp.durationMs + " ms)" + (resp.ok ? "" : " - " + resp.error.message));
        heartbeat(null);
        refreshUI();
    }

    G.AEMCP_tick = function () {
        if (B.inTick || !B.running) return;
        B.inTick = true;
        try {
            var t = now();
            if (t - (B.lastHeartbeat || 0) >= HEARTBEAT_MS) {
                B.lastHeartbeat = t;
                heartbeat(null);
                B.clients = readClients();
                refreshUI();
            }
            var files = new Folder(REQ).getFiles("*.json");
            if (files.length) {
                files.sort(byName);
                for (var i = 0; i < files.length; i++) {
                    processRequest(files[i]);
                    if (now() - t > 3000) break; // let After Effects breathe
                }
            }
        } catch (e) {
            log("Bridge error: " + e);
        } finally {
            B.inTick = false;
        }
    };

    function start() {
        if (B.taskId) { try { app.cancelTask(B.taskId); } catch (e) { /* stale id */ } }
        if (!ensureFolders()) {
            B.writeFailed = true;
            refreshUI();
            log("Cannot create " + BRIDGE);
            return;
        }
        // Clean requests left over from a previous session.
        var stale = new Folder(REQ).getFiles("*.work");
        for (var i = 0; i < stale.length; i++) stale[i].remove();
        B.running = true;
        B.startedAt = now();
        B.taskId = app.scheduleTask("AEMCP_tick()", TICK_MS, true);
        heartbeat(null);
        B.clients = readClients();
        log("Bridge started (panel " + PANEL_VERSION + ", After Effects " + app.version + ")");
        refreshUI();
    }

    function stop() {
        if (B.taskId) { try { app.cancelTask(B.taskId); } catch (e) { /* ignore */ } }
        B.taskId = null;
        B.running = false;
        heartbeat(null);
        log("Bridge stopped");
        refreshUI();
    }

    /* ------------------------------------------------------------ settings + launching assistants */

    function getSetting(key, dflt) {
        try { return app.settings.haveSetting(SETTINGS, key) ? app.settings.getSetting(SETTINGS, key) : dflt; } catch (e) { return dflt; }
    }

    function saveSetting(key, value) {
        try { app.settings.saveSetting(SETTINGS, key, String(value)); } catch (e) { /* settings not writable */ }
    }

    function assistantIndex() {
        var id = getSetting("assistant", "claude");
        for (var i = 0; i < ASSISTANTS.length; i++) if (ASSISTANTS[i].id === id) return i;
        return 0;
    }

    function launchOnStart() { return getSetting("launchOnStart", "false") === "true"; }

    /* Quote one argument for the shell that system.callSystem uses (sh on macOS, cmd on Windows). */
    function shq(s) {
        s = String(s);
        if (IS_WIN) return "\"" + s.replace(/"/g, "\"\"") + "\"";
        return "'" + s.replace(/'/g, "'\\''") + "'";
    }

    function hasFeature(info, name) {
        if (!info || !info.features) return false;
        for (var i = 0; i < info.features.length; i++) if (info.features[i] === name) return true;
        return false;
    }

    /* Run the ae-mcp CLI (`node dist/index.js <args>`) and return its output. It never talks to the
     * bridge, so blocking After Effects while it runs is safe (it returns within about a second). */
    function runCli(args, feature) {
        var info = readInstallInfo();
        if (!info || !info.nodePath || !info.serverPath) return { ok: false, out: "ae-mcp has not been set up on this machine. In a terminal, in the ae-mcp folder, run: node dist/index.js setup" };
        if (feature && !hasFeature(info, feature)) return { ok: false, out: "This needs ae-mcp 0.2 or newer (found " + info.serverVersion + "). Update it, then run `ae-mcp setup`." };
        var cmd = shq(info.nodePath) + " " + shq(info.serverPath) + " " + args + " 2>&1";
        if (IS_WIN) cmd = "cmd /c \"" + cmd + "\"";
        var out = "";
        try { out = system.callSystem(cmd); } catch (e) { return { ok: false, out: "Could not run ae-mcp: " + e }; }
        out = String(out || "").replace(/\s+$/, "");
        return { ok: out.indexOf("[x]") < 0, out: out }; // the CLI marks failures with [x] when piped
    }

    function launchAssistant() {
        var a = ASSISTANTS[assistantIndex()];
        if (!B.running) start();
        var args = "launch " + a.id + " --new-window";
        var pf = null;
        try { pf = app.project && app.project.file ? app.project.file : null; } catch (e) { pf = null; }
        if (pf) args += " --aep " + shq(pf.fsName) + " --cwd " + shq(pf.parent.fsName);
        log("Launching " + a.label + (pf ? " in " + File.decode(pf.parent.name) : " (project not saved: default folder)") + "...");
        var r = runCli(args, "launch");
        var lines = r.out.split(/\r?\n/);
        for (var i = lines.length - 1; i >= 0; i--) if (lines[i] !== "") log((r.ok ? "" : "FAIL ") + lines[i]);
        if (!r.ok) setStatus("bad", r.out.split(/\r?\n/)[0]);
    }

    /* ------------------------------------------------------------ UI */

    var COLORS = { ok: [0.30, 0.80, 0.40], wait: [0.95, 0.70, 0.20], bad: [0.95, 0.35, 0.30], busy: [0.35, 0.65, 1.0], off: [0.55, 0.55, 0.55] };

    function paint(ctrl, rgb) {
        try { ctrl.graphics.foregroundColor = ctrl.graphics.newPen(ctrl.graphics.PenType.SOLID_COLOR, rgb, 1); } catch (e) { /* headless */ }
    }

    function setStatus(kind, text) {
        if (!B.ui) return;
        try {
            paint(B.ui.dot, COLORS[kind]);
            paint(B.ui.status, COLORS[kind]);
            B.ui.status.text = text;
        } catch (e) { B.ui = null; }
    }

    function ago(ms) {
        var s = Math.round(ms / 1000);
        return s < 60 ? s + "s ago" : Math.round(s / 60) + " min ago";
    }

    function refreshUI() {
        var ui = B.ui;
        if (!ui) return;
        try {
            var allowed = scriptingAllowed();
            if (B.writeFailed || allowed === false) {
                setStatus("bad", "Can't write files. Enable Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network.");
            } else if (!B.running) {
                setStatus("off", "Bridge stopped. Click Start.");
            } else if (!B.clients.length) {
                setStatus("wait", "Waiting for an MCP client. Click Launch to open " + ASSISTANTS[assistantIndex()].label + " connected to After Effects.");
            } else {
                var names = [];
                for (var i = 0; i < B.clients.length; i++) names.push((B.clients[i].client || "MCP client") + (B.clients[i].serverVersion ? " (server " + B.clients[i].serverVersion + ")" : ""));
                setStatus("ok", "Connected: " + names.join(", "));
            }
            ui.bridgeLine.text = "Bridge: " + (B.running ? "running" : "stopped") + "   |   Panel " + PANEL_VERSION + "   |   AE " + app.version;
            ui.engineLine.text = "Engine: " + (B.libVersion ? B.libVersion : "not loaded yet (loads on first command)") + "   |   " + B.processed + " cmds, " + B.errors + " errors";
            ui.lastLine.text = B.last ? "Last: " + B.last.command + " " + (B.last.ok ? "ok" : "FAILED") + " (" + B.last.ms + " ms, " + ago(now() - B.last.time) + ")" : "Last: -";
            ui.toggle.text = B.running ? "Stop" : (launchOnStart() ? "Start + Launch" : "Start");
        } catch (e) {
            B.ui = null;
        }
    }

    function readInstallInfo() {
        try { return parse(readText(ROOT + "/install.json")); } catch (e) { return null; }
    }

    function readConfig() {
        try { var c = parse(readText(ROOT + "/config.json")); return (c && typeof c === "object") ? c : {}; } catch (e) { return {}; }
    }

    function showSetup() {
        var info = readInstallInfo();
        var server = info && info.serverPath ? info.serverPath : "/path/to/ae-mcp/dist/index.js";
        var node = info && info.nodePath ? info.nodePath : "node";
        var text = [
            "Easiest: click Launch in this panel. It opens the assistant in a terminal, in the",
            "project's folder, with After Effects already connected (saved projects also get a",
            ".claude folder with notes for the model).",
            "",
            "Make Claude Code always see After Effects (every folder, one time):",
            "   click \"Link Claude Code\" below, or run:  ae-mcp link",
            "   then in any terminal:  claude   (or: ae-mcp claude)",
            "",
            "Claude Desktop - add to claude_desktop_config.json:",
            "   {\"mcpServers\": {\"after-effects\": {\"command\": \"" + node + "\", \"args\": [\"" + server + "\"]}}}",
            "",
            "Any other MCP client: command `" + node + "` with argument `" + server + "` (stdio),",
            "or the ready-made config file " + ROOT + "/mcp.json",
            "",
            "Keep this panel open (or docked) while you work. Bridge folder:",
            "   " + BRIDGE,
            "",
            info ? "Server " + info.serverVersion + " last started " + ago(now() - info.time) + "." : "No server has started yet on this machine."
        ].join("\n");
        var d = new Window("dialog", "AE MCP - Setup");
        d.orientation = "column";
        d.alignChildren = ["fill", "top"];
        var e = d.add("edittext", undefined, text, { multiline: true, readonly: false, scrolling: true });
        e.preferredSize = [600, 300];
        var cg = d.add("group");
        cg.orientation = "row";
        cg.alignChildren = ["left", "center"];
        cg.add("statictext", undefined, "Custom command:");
        var cfg = readConfig();
        var custom = cg.add("edittext", undefined, cfg.customCommand || "");
        custom.preferredSize = [360, -1];
        custom.helpTip = "Used by the 'Custom command' assistant. Placeholders: {node} {server} {mcpConfig} {cwd}";
        var saveCustom = cg.add("button", undefined, "Save");
        saveCustom.onClick = function () {
            var c = readConfig();
            c.customCommand = custom.text;
            var ok = ensureFolder(ROOT) && writeText(ROOT + "/config.json", stringify(c));
            e.text = (ok ? "Saved the custom command to " : "Could not write ") + ROOT + "/config.json\n\n" + e.text;
        };
        var g = d.add("group");
        g.alignment = ["right", "top"];
        var link = g.add("button", undefined, "Link Claude Code");
        link.helpTip = "Registers the after-effects server with Claude Code for every folder (runs `ae-mcp link`).";
        link.onClick = function () {
            e.text = "Linking... (this takes a few seconds)\n\n" + e.text;
            var r = runCli("link claude", "link");
            e.text = r.out + "\n\n" + text;
            log(r.ok ? "Claude Code linked" : "Linking failed (see Setup)");
        };
        g.add("button", undefined, "Close", { name: "ok" });
        d.show();
    }

    function buildUI(host) {
        var w = (host instanceof Panel) ? host : new Window("palette", "AE MCP Bridge", undefined, { resizeable: true });
        w.orientation = "column";
        w.alignChildren = ["fill", "top"];
        w.spacing = 6;
        w.margins = 10;

        var head = w.add("group");
        head.orientation = "row";
        head.alignChildren = ["left", "center"];
        var dot = head.add("statictext", undefined, "\u25CF");
        var title = head.add("statictext", undefined, "AE MCP Bridge");
        try { title.graphics.font = ScriptUI.newFont(title.graphics.font.name, "BOLD", title.graphics.font.size); } catch (e) { /* default font */ }

        var status = w.add("statictext", undefined, "", { multiline: true });
        status.preferredSize = [280, 36];
        status.alignment = ["fill", "top"];

        var bridgeLine = w.add("statictext", undefined, "");
        var engineLine = w.add("statictext", undefined, "");
        var lastLine = w.add("statictext", undefined, "");
        bridgeLine.alignment = engineLine.alignment = lastLine.alignment = ["fill", "top"];

        var asg = w.add("group");
        asg.orientation = "row";
        asg.alignChildren = ["left", "center"];
        asg.add("statictext", undefined, "Assistant:");
        var labels = [];
        for (var i = 0; i < ASSISTANTS.length; i++) labels.push(ASSISTANTS[i].label);
        var assistant = asg.add("dropdownlist", undefined, labels);
        assistant.selection = assistantIndex();
        var launch = asg.add("button", undefined, "Launch");
        launch.helpTip = "Open the assistant in a terminal, in this project's folder, connected to After Effects (starts the bridge if needed).";
        var auto = w.add("checkbox", undefined, "Start also launches the assistant");
        auto.value = launchOnStart();

        var btns = w.add("group");
        btns.orientation = "row";
        var toggle = btns.add("button", undefined, "Start + Launch");
        var setup = btns.add("button", undefined, "Setup...");
        var folder = btns.add("button", undefined, "Open Folder");

        var logBox = w.add("edittext", undefined, B.log.join("\n"), { multiline: true, readonly: true, scrolling: true });
        logBox.preferredSize = [280, 140];
        logBox.alignment = ["fill", "fill"];

        toggle.onClick = function () {
            if (B.running) { stop(); return; }
            start();
            if (launchOnStart()) launchAssistant();
        };
        assistant.onChange = function () {
            if (assistant.selection) saveSetting("assistant", ASSISTANTS[assistant.selection.index].id);
            refreshUI();
        };
        auto.onClick = function () { saveSetting("launchOnStart", auto.value ? "true" : "false"); refreshUI(); };
        launch.onClick = launchAssistant;
        setup.onClick = showSetup;
        folder.onClick = function () { ensureFolders(); new Folder(BRIDGE).execute(); };

        B.ui = { win: w, dot: dot, status: status, bridgeLine: bridgeLine, engineLine: engineLine, lastLine: lastLine, toggle: toggle, logBox: logBox };
        w.onResizing = w.onResize = function () { this.layout.resize(); };
        w.onClose = function () { B.ui = null; };
        if (w instanceof Window) { w.center(); w.show(); } else { w.layout.layout(true); w.layout.resize(); }
    }

    buildUI(thisObj);
    if (!B.running) start(); else { log("Panel reopened; bridge already running"); refreshUI(); }
})(this);
