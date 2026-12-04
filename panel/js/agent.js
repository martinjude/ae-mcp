/*
 * Claude tab: a terminal (xterm.js) running Claude Code through dist/pty-host.js, which the panel starts
 * with the user's Node (so node-pty never has to match CEP's Node). The session opens in the project's
 * folder with After Effects connected, the project memory, permissions and activity hooks (src/launch.ts).
 */
(function () {
  "use strict";
  var X = window.AEMCP;
  if (!X) return;
  var $ = X.$, state = X.state, path = X.path;

  var Terminal = null, FitAddon = null, loadError = null;
  try {
    Terminal = X.nodeRequire(path.join(X.panelDir, "vendor", "xterm", "xterm.js")).Terminal;
    FitAddon = X.nodeRequire(path.join(X.panelDir, "vendor", "xterm", "addon-fit.js")).FitAddon;
  } catch (e) {
    loadError = e;
  }

  var term = null, fit = null, child = null, alive = false, buf = "";

  var CHIPS = [
    /* [emoji, label, prompt] */
    ["💬", "Do the comments", "Work through the open After Effects comments (list_comments): look at each target, make the change, check it with capture_frame, then resolve it with a one-line summary."],
    ["👀", "Review this comp", "Look at the active composition (get_composition, capture_frame with frames: 6) and give me a short motion review: timing, easing, spacing, hierarchy, readability. Don't change anything yet."],
    ["✨", "Animate selection", "Animate the layers I selected in After Effects (get_selection) in the style of the project brief. Plan the motion first in two or three lines, then do it and show me a contact sheet."],
    ["🧹", "Clean the project", "Use the project-cleanup skill: scan this project and propose a cleanup (folders, naming, unused items, missing footage). Show me the plan as a dry run before changing anything."],
    ["📝", "Fill the brief", "Ask me what this project is (style, rhythm and tempo, brand, audience, delivery), then save it with project_notes set_brief."],
    ["🧰", "Skills", "List the After Effects skills you have (get_skill) and tell me in one line each when you'd use them."],
  ];

  var FONT = "'Geist Mono', Menlo, 'SF Mono', Monaco, Consolas, monospace";

  /* Colors come from the panel's CSS tokens, so the terminal follows the dark and light themes. */
  function theme() {
    var css = getComputedStyle(document.documentElement);
    var v = function (name) { return css.getPropertyValue(name).trim(); };
    var light = document.documentElement.classList.contains("light");
    var t = {
      background: v("--term"), foreground: v("--fg"), cursor: v("--fg"), cursorAccent: v("--term"),
      selectionBackground: light ? "rgba(229,37,27,0.18)" : "rgba(255,59,48,0.3)",
      brightBlack: light ? "#8a8a8a" : "#5f5f5f",
    };
    if (light) t.black = v("--fg");
    return t;
  }

  function overlay(title, sub, showStart) {
    $("overlay-title").textContent = title;
    $("overlay-sub").textContent = sub;
    $("term-start").parentNode.hidden = !showStart;
    $("term-overlay").hidden = false;
  }

  function ensureTerm() {
    if (term || !Terminal) return !!term;
    term = new Terminal({
      fontFamily: FONT,
      fontSize: 11,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: true,
      allowProposedApi: true,
      theme: theme(),
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open($("term"));
    term.onData(function (d) { send({ t: "input", d: d }); });
    term.onResize(function (s) { send({ t: "resize", cols: s.cols, rows: s.rows }); });
    /* CEP doesn't always deliver clipboard events: handle Cmd+C (with a selection), Cmd+V and Cmd+K ourselves. */
    term.attachCustomKeyEventHandler(function (e) {
      if (e.type !== "keydown") return true;
      var mod = X.proc.platform === "darwin" ? e.metaKey : (e.ctrlKey && e.shiftKey);
      if (mod && (e.key === "c" || e.key === "C") && term.hasSelection()) { X.copyText(term.getSelection()); return false; }
      if (mod && (e.key === "v" || e.key === "V")) { paste(); return false; }
      if (mod && (e.key === "k" || e.key === "K")) { term.clear(); return false; }
      return true;
    });
    if (window.ResizeObserver) new ResizeObserver(function () { refit(); }).observe($("term"));
    /* xterm measures the cell size once: measure again when Geist Mono has loaded */
    if (document.fonts && document.fonts.load) {
      document.fonts.load("11px 'Geist Mono'").then(function () {
        term.options.fontFamily = "Menlo";
        term.options.fontFamily = FONT;
        refit();
      }, function () { /* keep the fallback */ });
    }
    X.on("theme", function () { term.options.theme = theme(); });
    return true;
  }

  function paste() {
    var text = "";
    try {
      text = X.childProcess.execSync(X.proc.platform === "darwin" ? "pbpaste" : "powershell -command Get-Clipboard", { encoding: "utf8", timeout: 3000 });
    } catch (e) { return; }
    if (text) term.paste(text);
  }

  function refit() {
    if (!term || state.tab !== "claude") return;
    try { fit.fit(); } catch (e) { /* hidden */ }
  }

  function send(msg) {
    if (child && alive) { try { child.stdin.write(JSON.stringify(msg) + "\n"); } catch (e) { /* gone */ } }
  }

  function handle(m) {
    if (m.t === "data") term.write(m.d);
    else if (m.t === "ready") {
      alive = true;
      state.pty = m.plan;
      $("term-overlay").hidden = true;
      X.addInfo("Started " + m.plan.label + " in " + m.plan.cwd + " (permissions: " + (m.plan.mode || "default") + ", " + m.backend + ")");
      for (var i = 0; i < (m.plan.notes || []).length; i++) X.addInfo(m.plan.notes[i]);
      term.focus();
      updateBadge();
      X.render();
    } else if (m.t === "error") {
      overlay("Couldn't start Claude", m.message + (m.hint ? "\n" + m.hint : ""), true);
      X.addInfo(m.message, true);
    } else if (m.t === "exit") {
      ended("The session ended" + (m.code ? " (exit code " + m.code + ")" : "") + ".");
    }
  }

  function ended(msg) {
    alive = false;
    child = null;
    state.pty = null;
    overlay(msg, "Start a new session, or resume the last one.", true);
    updateBadge();
    X.render();
  }

  function start(resume) {
    if (!Terminal) { overlay("The terminal couldn't load", String(loadError && loadError.message || loadError) + "\nUse Studio > Terminal instead.", false); return; }
    if (child) { stop(); setTimeout(function () { start(resume); }, 350); return; }
    var si = X.serverInfo();
    if (!si.nodePath || !si.serverPath) { overlay("Setup needed", "Run `node dist/index.js install` in the ae-mcp folder, then reopen this panel.", false); return; }
    ensureTerm();
    term.reset();
    refit();
    var host = path.join(path.dirname(si.serverPath), "pty-host.js");
    var args = [host, "claude", "--cols", String(term.cols || 100), "--rows", String(term.rows || 30)];
    if (state.project.path) args.push("--aep", state.project.path);
    if (resume) args.push("--", "--continue");
    overlay("Starting…", "Opening Claude Code" + (state.project.path ? " in " + path.dirname(state.project.path) : "") + ".", false);
    try {
      child = X.childProcess.spawn(si.nodePath, args, { cwd: path.dirname(si.serverPath), env: X.childEnv() });
    } catch (e) {
      ended("Couldn't start: " + e.message);
      return;
    }
    alive = true;
    buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", function (chunk) {
      buf += chunk;
      var i;
      while ((i = buf.indexOf("\n")) >= 0) {
        var line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch (e) { /* partial */ }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", function (d) { X.addInfo("terminal: " + String(d).trim().slice(0, 200), true); });
    child.on("exit", function () { if (child) ended("The session ended."); });
    child.on("error", function (e) { ended("Couldn't start: " + e.message); });
  }

  function stop() {
    if (!child) return;
    send({ t: "kill" });
    var c = child;
    setTimeout(function () { try { c.kill(); } catch (e) { /* gone */ } }, 1500);
    child = null;
    alive = false;
    state.pty = null;
    updateBadge();
  }

  /** Type a prompt into Claude (starting it first if needed). */
  function say(text) {
    X.showTab("claude");
    if (!alive) {
      start(false);
      var tries = 0, wait = setInterval(function () {
        tries++;
        if (alive && state.pty && tries > 8) { clearInterval(wait); typeIn(text); }
        else if (tries > 60) clearInterval(wait);
      }, 500);
      return;
    }
    typeIn(text);
  }
  function typeIn(text) {
    send({ t: "input", d: text });
    setTimeout(function () { send({ t: "input", d: "\r" }); }, 120);
    if (term) term.focus();
  }

  function updateBadge() {
    var b = $("claude-badge"), cls = "badge";
    var waiting = false, working = false, planning = false;
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      if (Date.now() - s.time > 30 * 60 * 1000 && s.state !== "idle") continue;
      if (s.state === "waiting") waiting = true;
      else if (s.state === "planning") planning = true;
      else if (s.state === "working") working = true;
    }
    if (waiting) cls += " alert";
    else if (planning) cls += " plan";
    else if (working) cls += " busy";
    else if (alive) cls += " live";
    b.className = cls;
  }

  for (var c = 0; c < CHIPS.length; c++) {
    (function (chip) {
      var btn = document.createElement("button");
      btn.className = "chip";
      btn.type = "button";
      var emo = document.createElement("span");
      emo.className = "emo";
      emo.textContent = chip[0];
      btn.appendChild(emo);
      btn.appendChild(document.createTextNode(chip[1]));
      btn.title = chip[2];
      btn.addEventListener("click", function () { say(chip[2]); });
      $("chips").appendChild(btn);
    })(CHIPS[c]);
  }

  $("term-start").addEventListener("click", function () { start(false); });
  $("term-continue").addEventListener("click", function () { start(true); });
  $("term-restart").addEventListener("click", function () { start(false); });
  $("term-stop").addEventListener("click", function () { if (child) { stop(); ended("Session stopped."); } });

  X.on("tab", function (t) { if (t === "claude") setTimeout(function () { refit(); if (term && alive) term.focus(); }, 260); });
  X.on("tick", updateBadge);
  X.on("unload", function () { if (child) send({ t: "kill" }); });

  if (!Terminal) overlay("The terminal couldn't load", String(loadError && loadError.message || loadError), false);

  X.agent = { start: start, stop: stop, say: say, isRunning: function () { return alive; } };
})();
