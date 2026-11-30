/* AE MCP Bridge - dockable After Effects panel that connects After Effects to the ae-mcp server.
 *
 * Install: run `ae-mcp setup` (or copy this file into <After Effects>/Scripts/ScriptUI Panels/),
 * restart After Effects, then open Window > AE MCP Bridge.jsx. "Launch" opens an assistant
 * (Claude Code by default) in a terminal, in the project's folder, already connected.
 * Requires Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network".
 *
 * After Effects cancels every scheduled script task whenever it shows a modal window (saving, Save
 * a Copy, alerts, this panel's own dialogs). The ae-mcp server notices and restarts the loop from
 * outside (AEMCP_revive, via AppleScript / AfterFX -r); hovering the panel and closing our own
 * dialogs restart it too.
 *
 * This panel is deliberately thin and version-agnostic. It only moves JSON requests and responses
 * through a folder and shows connection status and what Claude is doing (from the server's presence
 * files and the Claude Code hooks of launched sessions), with an 8-bit robot. All After Effects logic
 * (the "engine") and the robot's frames ship with the MCP server and are hot-loaded from the bridge
 * folder, so updating the server updates the AE side without reinstalling this panel.
 * Keep this file ES3 and ASCII-only.
 */
(function (thisObj) {
    var PANEL_VERSION = "0.5.0";
    var PROTOCOL = 1;
    /* Every tick runs a script on After Effects' main thread, which disturbs the cursor and drags a little:
     * tick fast only while Claude is active, slowly otherwise. (The CEP "AE MCP" panel avoids this entirely.) */
    var TICK_FAST_MS = 250;
    var TICK_IDLE_MS = 1000;
    var ACTIVE_MS = 30000;
    var TICK_MS = TICK_FAST_MS;
    var HEARTBEAT_MS = 1000;
    var CLIENT_STALE_MS = 10000;
    var MAX_LOG = 80;
    /* Activity display: how long a finished command shows as "editing", how long after the last command a
     * session without hooks still counts as working, how long errors and "done" stay up. */
    var SHOW_CMD_MS = 1500;
    var THINK_MS = 20000;
    var OOPS_MS = 4000;
    var DONE_MS = 5000;
    var SESSION_STALE_MS = 30 * 60 * 1000;
    /* Longest a tick may keep After Effects busy with queued requests before letting the user act. */
    var TICK_BUDGET_MS = 1000;
    var SETTINGS = "AE MCP Bridge";
    var IS_WIN = $.os.indexOf("Windows") >= 0;
    var ASSISTANTS = [{ id: "claude", label: "Claude Code" }, { id: "custom", label: "Custom command" }];
    var PERMS = [
        { id: "ask", label: "Ask every time" },
        { id: "standard", label: "Standard (recommended)" },
        { id: "all", label: "All After Effects tools" },
        { id: "yolo", label: "YOLO - never ask" }
    ];
    var BRIEF_FIELDS = [
        { key: "style", label: "Style & look", tip: "Visual style, mood, references, what it should feel like." },
        { key: "rhythm", label: "Rhythm & timing", tip: "Pacing, cutting on beats, typical animation lengths, easing feel." },
        { key: "brand", label: "Brand", tip: "Colors, fonts, logo rules." },
        { key: "audience", label: "Audience & tone", tip: "Who it is for and the tone of voice." },
        { key: "delivery", label: "Delivery", tip: "Formats, sizes, frame rate, durations, safe areas, captions." },
        { key: "instructions", label: "Instructions for Claude", tip: "Do's and don'ts, naming, how you like to work." }
    ];
    /* Backup one-shot task for the rare case where only the loop task dies (a modal kills it too). */
    var WATCHDOG_MS = [5000];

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

    function appPath() {
        if (B.appPath === undefined) B.appPath = (function () { try { return Folder.appPackage.fsName; } catch (e) { return null; } })();
        return B.appPath;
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
            project: projectName(),
            appPath: appPath()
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

    /* Claude Code sessions reported by the hooks ae-mcp installs in launched sessions. */
    function readSessions() {
        var folder = new Folder(BRIDGE + "/sessions");
        if (!folder.exists) return [];
        var files = folder.getFiles("*.json"), out = [], t = now();
        for (var i = 0; i < files.length; i++) {
            try {
                var o = parse(readText(files[i].fsName));
                if (o && t - o.time < 12 * 3600 * 1000) out.push(o);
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
            heartbeat({ command: req.command, label: req.label || null, since: t0 });
            setStatus("busy", "Claude: " + (req.label || req.command) + "...");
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
        var cmd = req ? req.command : "?", label = (req && req.label) || cmd;
        B.last = { command: cmd, label: label, kind: (req && req.kind) || "edit", ok: resp.ok, ms: resp.durationMs, time: now(), error: resp.ok ? null : resp.error.message };
        try { if (G.AEMCP_STATE && G.AEMCP_STATE.lastCompName) B.lastComp = G.AEMCP_STATE.lastCompName; } catch (e3) { /* engine state */ }
        log((resp.ok ? "OK   " : "FAIL ") + label + " (" + resp.durationMs + " ms)" + (resp.ok ? "" : " - " + resp.error.message));
        heartbeat(null);
        refreshUI();
    }

    G.AEMCP_tick = function () {
        if (B.inTick || !B.running) return;
        B.inTick = true;
        try {
            var t = now();
            B.lastTickAt = t;
            if (t - (B.lastHeartbeat || 0) >= HEARTBEAT_MS) {
                B.lastHeartbeat = t;
                if (t - (B.lastArmed || 0) >= 4000) { B.lastArmed = t; armWatchdog(); }
                heartbeat(null);
                B.clients = readClients();
                B.sessions = readSessions();
                if (t - (B.spritesCheckedAt || 0) > 30000) { B.spritesCheckedAt = t; loadSprites(); }
                refreshUI();
            }
            var files = new Folder(REQ).getFiles("*.json");
            if (files.length) {
                files.sort(byName);
                for (var i = 0; i < files.length; i++) {
                    processRequest(files[i]);
                    if (now() - t > TICK_BUDGET_MS) break; // let the user act between commands
                }
            }
            animate();
            adaptTick(t);
        } catch (e) {
            log("Bridge error: " + e);
        } finally {
            B.inTick = false;
        }
    };

    function isActive(t) {
        if (B.last && t - B.last.time < ACTIVE_MS) return true;
        var s = B.sessions || [];
        for (var i = 0; i < s.length; i++) if (s[i].state === "working" || s[i].state === "planning" || s[i].state === "waiting") return true;
        return false;
    }

    function adaptTick(t) {
        var want = isActive(t) ? TICK_FAST_MS : TICK_IDLE_MS;
        if (want === TICK_MS) return;
        TICK_MS = want;
        if (B.taskId) { try { app.cancelTask(B.taskId); } catch (e) { /* gone */ } }
        B.taskId = app.scheduleTask("AEMCP_tick()", TICK_MS, true);
    }

    /* ------------------------------------------------------------ keeping the loop alive */

    function armWatchdog() {
        var ids = B.watchdogIds || [], i;
        for (i = 0; i < ids.length; i++) { try { app.cancelTask(ids[i]); } catch (e) { /* already ran */ } }
        B.watchdogIds = [];
        for (i = 0; i < WATCHDOG_MS.length; i++) B.watchdogIds.push(app.scheduleTask("AEMCP_watchdog()", WATCHDOG_MS[i], false));
    }

    function stale() { return now() - (B.lastTickAt || 0) > 4 * TICK_IDLE_MS + 1000; }

    /* Replace the loop task. Cheap and idempotent; logs only when the loop had really stopped. */
    function restartLoop(why) {
        if (!B.running) return "stopped";
        var wasStale = stale();
        if (B.taskId) { try { app.cancelTask(B.taskId); } catch (e) { /* gone */ } }
        B.taskId = app.scheduleTask("AEMCP_tick()", TICK_MS, true);
        B.lastTickAt = now();
        armWatchdog();
        heartbeat(null);
        if (wasStale) {
            B.resumes = (B.resumes || 0) + 1;
            log("Resumed after After Effects paused scripts (" + why + ")");
            healUI();
        }
        return wasStale ? "restarted" : "alive";
    }

    /* After a modal window (Save a Copy, alerts...) ScriptUI panels can come back disabled or with a
     * stale layout; make the panel clickable again and redraw it. */
    function healUI() {
        if (!B.ui) return;
        try {
            B.ui.win.enabled = true;
            B.ui.win.layout.layout(true);
            B.ui.win.layout.resize();
            B.spriteShown = null;
            refreshUI();
        } catch (e) { B.ui = null; }
    }

    G.AEMCP_watchdog = function () { if (B.running && stale()) restartLoop("watchdog"); };
    /* Called by the ae-mcp server from outside (AppleScript DoScriptFile / AfterFX -r). */
    G.AEMCP_revive = function (why) { return restartLoop(why || "external"); };

    function reviveIfStale(why) { if (B.running && stale()) restartLoop(why); }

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
        B.lastTickAt = now();
        armWatchdog();
        heartbeat(null);
        B.clients = readClients();
        B.sessions = readSessions();
        log("Bridge started (panel " + PANEL_VERSION + ", After Effects " + app.version + ")");
        log("Tip: the new AE MCP panel (Window > Extensions > AE MCP, `ae-mcp install`) replaces this one: smoother cursor, Claude inside the panel, comments and skills.");
        refreshUI();
    }

    function stop() {
        if (B.taskId) { try { app.cancelTask(B.taskId); } catch (e) { /* ignore */ } }
        var ids = B.watchdogIds || [];
        for (var i = 0; i < ids.length; i++) { try { app.cancelTask(ids[i]); } catch (e2) { /* ran */ } }
        B.watchdogIds = [];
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
        if (feature && !hasFeature(info, feature)) return { ok: false, out: "This needs a newer ae-mcp (found " + info.serverVersion + "). Update it, then run `ae-mcp setup`." };
        var cmd = shq(info.nodePath) + " " + shq(info.serverPath) + " " + args + " 2>&1";
        if (IS_WIN) cmd = "cmd /c \"" + cmd + "\"";
        var out = "";
        try { out = system.callSystem(cmd); } catch (e) { return { ok: false, out: "Could not run ae-mcp: " + e }; }
        out = String(out || "").replace(/\s+$/, "");
        return { ok: out.indexOf("[x]") < 0, out: out }; // the CLI marks failures with [x] when piped
    }

    function projectFile() {
        try { return app.project && app.project.file ? app.project.file : null; } catch (e) { return null; }
    }

    function hasAeRule(list) {
        if (!(list instanceof Array)) return false;
        for (var i = 0; i < list.length; i++) if (typeof list[i] === "string" && list[i].indexOf("mcp__after-effects") === 0) return true;
        return false;
    }

    function has(list, v) {
        if (!(list instanceof Array)) return false;
        for (var i = 0; i < list.length; i++) if (list[i] === v) return true;
        return false;
    }

    /* Permission mode of a project folder, read from its .claude/settings.json (same rules as the CLI). */
    function permMode(dir) {
        var dflt = readConfig().permissions || "standard";
        if (!dir) return dflt;
        var s = null;
        try { s = parse(readText(dir + "/.claude/settings.json")); } catch (e) { s = null; }
        if (!s || !s.permissions) return dflt;
        var p = s.permissions;
        if (p.defaultMode === "bypassPermissions") return "yolo";
        if (!has(p.allow, "mcp__after-effects") && !has(p.allow, "mcp__after-effects__*")) return hasAeRule(p.allow) || hasAeRule(p.ask) ? "ask" : dflt;
        return has(p.ask, "mcp__after-effects__run_extendscript") ? "standard" : "all";
    }

    function permIndex(id) {
        for (var i = 0; i < PERMS.length; i++) if (PERMS[i].id === id) return i;
        return 1;
    }

    function showPermMode() {
        if (!B.ui || !B.ui.perm) return;
        B.permGuard = true;
        try { B.ui.perm.selection = permIndex(B.permMode); } catch (e) { /* closed */ }
        B.permGuard = false;
    }

    /* Re-read per-project settings when another project is opened or the project is saved elsewhere. */
    function syncProject() {
        var pf = projectFile(), path = pf ? pf.fsName : "";
        var changed = path !== B.uiProject || !B.permMode;
        if (!changed && now() - (B.permCheckedAt || 0) < 5000) return;
        B.permCheckedAt = now();
        var mode = permMode(pf ? pf.parent.fsName : null);
        if (!changed && mode === B.permMode) return;
        B.uiProject = path;
        B.permMode = mode;
        showPermMode();
        try {
            B.ui.perm.helpTip = pf ? "Permissions for Claude Code in this project (" + File.decode(pf.parent.name) + "/.claude/settings.json)." : "Default permissions for new and unsaved projects (save the project to set them per project).";
            B.ui.briefBtn.enabled = !!pf;
        } catch (e) { /* closed */ }
    }

    function setPermMode(id) {
        if (id === B.permMode) return;
        if (id === "yolo") {
            var sure = confirm("YOLO mode: Claude Code will run every tool in this project without asking - After Effects changes, raw scripts, shell commands and file edits.\n\nUse it only for projects that are backed up. Continue?");
            restartLoop("dialog closed");
            if (!sure) { showPermMode(); return; }
        }
        var pf = projectFile();
        var r = runCli("permissions " + id + (pf ? " --aep " + shq(pf.fsName) : " --default"), "permissions");
        var lines = r.out.split(/\r?\n/);
        log((r.ok ? "" : "FAIL ") + lines[lines.length - 1]);
        if (r.ok) B.permMode = id;
        showPermMode();
    }

    function showBrief() {
        var pf = projectFile();
        if (!pf) { alert("Save the project first: the brief is stored next to the .aep, in .claude/CLAUDE.md."); restartLoop("dialog closed"); return; }
        var r = runCli("brief --aep " + shq(pf.fsName) + " --json", "brief"), data = null;
        if (r.ok) { try { data = parse(r.out.substr(r.out.indexOf("{"))); } catch (e) { data = null; } }
        // Never open an empty editor over a brief we couldn't read: saving it would erase the brief.
        if (!data || typeof data !== "object") { alert("Could not read the project brief:\n" + r.out); restartLoop("dialog closed"); return; }
        var d = new Window("dialog", "Project brief - " + File.decode(pf.name));
        d.orientation = "column";
        d.alignChildren = ["fill", "top"];
        d.spacing = 4;
        var intro = d.add("statictext", undefined, "What Claude should know about this project. Saved in .claude/CLAUDE.md next to the project; Claude reads it at the start of every session.", { multiline: true });
        intro.preferredSize = [560, 34];
        var fields = {}, i;
        for (i = 0; i < BRIEF_FIELDS.length; i++) {
            var f = BRIEF_FIELDS[i];
            var lbl = d.add("statictext", undefined, f.label);
            try { lbl.graphics.font = ScriptUI.newFont(lbl.graphics.font.name, "BOLD", lbl.graphics.font.size); } catch (e2) { /* default font */ }
            var t = d.add("edittext", undefined, data[f.key] || "", { multiline: true, scrolling: true });
            t.preferredSize = [560, 52];
            t.helpTip = f.tip;
            fields[f.key] = t;
            if (f.key === "rhythm") {
                var bg = d.add("group");
                bg.add("statictext", undefined, "Tempo (BPM, optional):");
                fields.bpm = bg.add("edittext", undefined, data.bpm ? String(data.bpm) : "");
                fields.bpm.preferredSize = [60, -1];
                fields.bpm.helpTip = "Music tempo. Claude uses it to place keyframes on beats (beat = 60 / BPM seconds).";
            }
        }
        var g = d.add("group");
        g.alignment = ["right", "top"];
        var cancel = g.add("button", undefined, "Cancel", { name: "cancel" });
        var save = g.add("button", undefined, "Save", { name: "ok" });
        var saved = false;
        save.onClick = function () {
            var out = {};
            for (var j = 0; j < BRIEF_FIELDS.length; j++) out[BRIEF_FIELDS[j].key] = fields[BRIEF_FIELDS[j].key].text;
            out.bpm = fields.bpm.text;
            var tmp = ROOT + "/launch/brief-edit.json";
            ensureFolder(ROOT + "/launch");
            if (!writeText(tmp, stringify(out))) { alert("Could not write " + tmp); return; }
            var res = runCli("brief --aep " + shq(pf.fsName) + " --set-file " + shq(tmp), "brief");
            if (!res.ok) { alert(res.out); return; }
            saved = true;
            d.close();
        };
        cancel.onClick = function () { d.close(); };
        d.show();
        restartLoop("dialog closed");
        if (saved) log("Project brief saved");
    }

    function launchAssistant() {
        var a = ASSISTANTS[assistantIndex()];
        if (!B.running) start();
        var args = "launch " + a.id + " --new-window";
        var pf = projectFile();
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

    /* Only touch controls whose content changed: every assignment makes ScriptUI redraw. */
    function setText(ctrl, text) {
        if (ctrl.text !== text) ctrl.text = text;
    }

    function setColor(ctrl, kind) {
        if (ctrl.aemcpColor === kind) return;
        paint(ctrl, COLORS[kind]);
        ctrl.aemcpColor = kind;
    }

    function setStatus(kind, text) {
        if (!B.ui) return;
        try {
            setColor(B.ui.dot, kind);
            setColor(B.ui.status, kind);
            setText(B.ui.status, text);
        } catch (e) { B.ui = null; }
    }

    function clock(t) {
        var d = new Date(t);
        return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
    }

    function ago(ms) {
        var s = Math.round(ms / 1000);
        return s < 60 ? s + "s ago" : Math.round(s / 60) + " min ago";
    }

    function span(ms) {
        var s = Math.round(ms / 1000);
        return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + ("0" + (s % 60)).slice(-2) + "s";
    }

    /* The preference only changes in Preferences; reading it every second costs for nothing. */
    function allowedCached() {
        if (B.allowedAt === undefined || now() - B.allowedAt > 30000 || B.writeFailed) {
            B.allowed = scriptingAllowed();
            B.allowedAt = now();
        }
        return B.allowed;
    }

    /* What Claude is doing and what the user should do: {sprite, line, hint, color}. Sources: this
     * panel's last command, the servers' presence files (command in flight, last call) and the Claude
     * Code sessions' hook files (turn in progress, waiting for the user, done). */
    function activityView() {
        var t = now(), i, c, s;
        if (!B.running) return { sprite: "off", line: "Bridge stopped.", hint: "Click Start so Claude can work in After Effects.", color: "off" };
        if (B.writeFailed || B.allowed === false) return { sprite: "oops", line: "After Effects can't write files.", hint: "Enable Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network.", color: "bad" };
        if (!B.clients || !B.clients.length) return { sprite: "sleep", line: "Claude is not connected.", hint: "Click Launch to open " + ASSISTANTS[assistantIndex()].label + " in this project's folder.", color: "wait" };
        var srvLast = null;
        for (i = 0; i < B.clients.length; i++) {
            c = B.clients[i];
            if (c.lastCall && (!srvLast || c.lastCall.at > srvLast.at)) srvLast = c.lastCall;
        }
        var working = null, waiting = null, done = null, sessions = B.sessions || [];
        for (i = 0; i < sessions.length; i++) {
            s = sessions[i];
            if (s.state === "waiting" && t - s.time < SESSION_STALE_MS) { if (!waiting || s.since > waiting.since) waiting = s; }
            else if ((s.state === "working" || s.state === "planning") && t - s.time < SESSION_STALE_MS) { if (!working || s.since > working.since) working = s; }
            else if (s.state === "idle" && s.finishedAt && t - s.finishedAt < DONE_MS) done = s;
        }
        var last = B.last, lastAt = Math.max(last ? last.time : 0, srvLast ? srvLast.at : 0);
        if (last && !last.label) last.label = last.command; // set by an older panel before a reinstall
        var lastLabel = srvLast && (!last || srvLast.at > last.time + 2000) ? srvLast.label : (last ? last.label : null);
        var where = B.lastComp ? " \"" + B.lastComp + "\"" : " the project";
        if (last && !last.ok && t - last.time < OOPS_MS) {
            return { sprite: "oops", line: "Claude: " + last.label + " - failed.", hint: (last.error ? String(last.error).substr(0, 120) + " " : "") + "Claude usually fixes this by itself.", color: "bad" };
        }
        if (waiting && (!srvLast || srvLast.at < waiting.since)) {
            return { sprite: "alert", line: "Claude needs you in the terminal" + (waiting.message ? ": " + waiting.message : "."), hint: "Answer or approve there. Meanwhile After Effects is yours.", color: "wait" };
        }
        if (last && t - last.time < SHOW_CMD_MS) {
            if (last.kind === "inspect") return { sprite: "look", line: "Claude: " + last.label, hint: "Claude is looking at" + where + ".", color: "busy" };
            return { sprite: "act", line: "Claude: " + last.label, hint: "Claude is editing" + where + ": hands off for a moment.", color: "busy" };
        }
        var hooks = sessions.length > 0;
        if (working || waiting || (!hooks && lastAt && t - lastAt < THINK_MS)) {
            var started = working ? (working.turnStartedAt || working.since) : null;
            return {
                sprite: "think",
                line: "Claude is working" + (started ? " (" + span(t - started) + ")" : "") + (lastLabel ? " - last: " + lastLabel + ", " + ago(t - lastAt) : "") + ".",
                hint: "It may change" + where + " any second: avoid editing it until Claude is done (other comps are fine).",
                color: "busy"
            };
        }
        if (done) return { sprite: "happy", line: "Claude is done.", hint: "Your turn: After Effects is all yours.", color: "ok" };
        return { sprite: "idle", line: "Claude is idle.", hint: "Ask in the terminal. You're free to work in After Effects.", color: "ok" };
    }

    /* ------------------------------------------------------------ 8-bit robot */

    /* Frames and timing come from the server (bridge/sprites/manifest.json). */
    function loadSprites() {
        var m = null;
        try { m = parse(readText(BRIDGE + "/sprites/manifest.json")); } catch (e) { m = null; }
        if (!m || !m.states) return false;
        if (B.spriteDef && B.spriteDef.version === m.version && B.spriteImgs) { ensureSpriteControl(); return true; }
        var imgs = {}, st, i, f;
        try {
            for (st in m.states) {
                if (!m.states.hasOwnProperty(st)) continue;
                for (i = 0; i < m.states[st].frames.length; i++) {
                    f = m.states[st].frames[i];
                    if (!imgs[f]) imgs[f] = ScriptUI.newImage(BRIDGE + "/sprites/" + f);
                }
            }
        } catch (e2) { return false; }
        B.spriteDef = m;
        B.spriteImgs = imgs;
        B.spriteShown = null;
        ensureSpriteControl();
        return true;
    }

    function ensureSpriteControl() {
        var ui = B.ui;
        if (!ui || ui.sprite || !B.spriteImgs || !B.spriteDef) return;
        try {
            var first = B.spriteDef.states.idle ? B.spriteDef.states.idle.frames[0] : null;
            if (!first || !B.spriteImgs[first]) return;
            ui.sprite = ui.spriteHost.add("image", undefined, B.spriteImgs[first]);
            ui.sprite.helpTip = "What Claude is doing";
            B.spriteShown = first;
            ui.win.layout.layout(true);
            ui.win.layout.resize();
        } catch (e) { /* no images in this ScriptUI */ }
    }

    function spritesOn() { return getSetting("animate", "true") === "true"; }

    /* Show the frame of the current state for this moment (frame 0 when animations are off). */
    function animate() {
        var ui = B.ui;
        if (!ui || !ui.sprite || !B.spriteDef) return;
        var def = B.spriteDef.states[(B.view && B.view.sprite) || "idle"] || B.spriteDef.states.idle;
        if (!def) return;
        var idx = B.animOn === false ? 0 : Math.floor(now() / def.ms) % def.frames.length;
        var f = def.frames[idx];
        if (f === B.spriteShown || !B.spriteImgs[f]) return;
        try { ui.sprite.image = B.spriteImgs[f]; B.spriteShown = f; } catch (e) { B.ui = null; }
    }

    function refreshUI() {
        var ui = B.ui;
        if (!ui) return;
        try {
            var allowed = allowedCached();
            if (B.writeFailed || allowed === false) {
                setStatus("bad", "Can't write files. Enable Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network.");
            } else if (!B.running) {
                setStatus("off", "Bridge stopped. Click Start.");
            } else if (!B.clients.length) {
                setStatus("wait", "Waiting for an MCP client.");
            } else {
                var names = [];
                for (var i = 0; i < B.clients.length; i++) names.push((B.clients[i].client || "MCP client") + (B.clients[i].serverVersion ? " (server " + B.clients[i].serverVersion + ")" : ""));
                setStatus("ok", "Connected: " + names.join(", "));
            }
            var v = activityView();
            B.view = v;
            setText(ui.activity, v.line);
            setText(ui.hint, v.hint);
            setColor(ui.hint, v.color);
            setText(ui.bridgeLine, "Bridge: " + (B.running ? "running" : "stopped") + "   |   Panel " + PANEL_VERSION + "   |   AE " + app.version);
            setText(ui.engineLine, "Engine: " + (B.libVersion ? B.libVersion : "not loaded yet (loads on first command)") + "   |   " + B.processed + " cmds, " + B.errors + " errors");
            setText(ui.lastLine, B.last ? "Last: " + (B.last.label || B.last.command) + " - " + (B.last.ok ? "ok" : "FAILED") + " (" + B.last.ms + " ms, at " + clock(B.last.time) + ")" : "Last: -");
            setText(ui.toggle, B.running ? "Stop" : (launchOnStart() ? "Start + Launch" : "Start"));
            animate();
            syncProject();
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
        showSetupDialog();
        restartLoop("dialog closed");
    }

    function showSetupDialog() {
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
            "Saving in After Effects pauses script panels. ae-mcp resumes the bridge by itself",
            "(macOS asks once to let your terminal control After Effects: run `ae-mcp allow-resume`).",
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
        head.alignChildren = ["left", "top"];
        head.alignment = ["fill", "top"];
        var spriteHost = head.add("group");
        spriteHost.preferredSize = [60, 48];
        spriteHost.margins = 0;
        var hcol = head.add("group");
        hcol.orientation = "column";
        hcol.alignChildren = ["fill", "top"];
        hcol.alignment = ["fill", "top"];
        hcol.spacing = 2;
        var trow = hcol.add("group");
        trow.orientation = "row";
        trow.alignChildren = ["left", "center"];
        var dot = trow.add("statictext", undefined, "\u25CF");
        var title = trow.add("statictext", undefined, "AE MCP Bridge");
        try { title.graphics.font = ScriptUI.newFont(title.graphics.font.name, "BOLD", title.graphics.font.size); } catch (e) { /* default font */ }
        var status = hcol.add("statictext", undefined, "", { multiline: true });
        status.preferredSize = [210, 30];
        status.alignment = ["fill", "top"];

        // What Claude is doing, and whether to keep your hands off After Effects.
        var activity = w.add("statictext", undefined, "", { multiline: true });
        activity.preferredSize = [280, 30];
        activity.alignment = ["fill", "top"];
        try { activity.graphics.font = ScriptUI.newFont(activity.graphics.font.name, "BOLD", activity.graphics.font.size); } catch (e4) { /* default font */ }
        var hint = w.add("statictext", undefined, "", { multiline: true });
        hint.preferredSize = [280, 30];
        hint.alignment = ["fill", "top"];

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
        var pg = w.add("group");
        pg.orientation = "row";
        pg.alignChildren = ["left", "center"];
        pg.add("statictext", undefined, "Permissions:");
        var plabels = [];
        for (var pi = 0; pi < PERMS.length; pi++) plabels.push(PERMS[pi].label);
        var perm = pg.add("dropdownlist", undefined, plabels);
        var briefBtn = pg.add("button", undefined, "Brief...");
        briefBtn.helpTip = "Describe the project's style, rhythm, brand and anything Claude should know.";
        var opts = w.add("group");
        opts.orientation = "row";
        opts.alignChildren = ["left", "center"];
        var auto = opts.add("checkbox", undefined, "Start also launches the assistant");
        auto.value = launchOnStart();
        var anim = opts.add("checkbox", undefined, "Animate");
        anim.value = spritesOn();
        anim.helpTip = "Animate the robot that shows what Claude is doing (off: still frames).";
        B.animOn = anim.value;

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
        anim.onClick = function () { saveSetting("animate", anim.value ? "true" : "false"); B.animOn = anim.value; B.spriteShown = null; animate(); };
        launch.onClick = launchAssistant;
        perm.onChange = function () { if (!B.permGuard && perm.selection) setPermMode(PERMS[perm.selection.index].id); };
        briefBtn.onClick = showBrief;
        // Hovering or focusing the panel resumes a loop that After Effects paused.
        try { w.addEventListener("mouseover", function () { reviveIfStale("panel"); }); } catch (e) { /* older ScriptUI */ }
        try { logBox.addEventListener("mouseover", function () { reviveIfStale("panel"); }); } catch (e3) { /* older ScriptUI */ }
        setup.onClick = showSetup;
        folder.onClick = function () { ensureFolders(); new Folder(BRIDGE).execute(); };

        B.ui = { win: w, dot: dot, status: status, activity: activity, hint: hint, spriteHost: spriteHost, sprite: null, bridgeLine: bridgeLine, engineLine: engineLine, lastLine: lastLine, toggle: toggle, logBox: logBox, perm: perm, briefBtn: briefBtn };
        B.uiProject = null;
        B.spriteShown = null;
        if (!loadSprites()) ensureSpriteControl();
        if (w instanceof Window) w.onActivate = function () { reviveIfStale("panel"); };
        w.onResizing = w.onResize = function () { this.layout.resize(); };
        w.onClose = function () { B.ui = null; };
        if (w instanceof Window) { w.center(); w.show(); } else { w.layout.layout(true); w.layout.resize(); }
    }

    buildUI(thisObj);
    if (!B.running) start(); else { log("Panel reopened; bridge already running"); restartLoop("panel reopened"); refreshUI(); }
})(this);
