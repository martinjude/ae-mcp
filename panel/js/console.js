/*
 * Studio tab: session launcher (new or resumed conversation, permissions, folder), project memory editors
 * (brief, notes in CLAUDE.md, skills), the MCP tools, live Claude sessions and the activity log. Everything
 * goes through the server CLI, so the logic stays in src/ and updates with the server.
 */
(function () {
  "use strict";
  var X = window.AEMCP;
  if (!X) return;
  var $ = X.$, state = X.state;

  var info = null;
  var infoPending = false, infoAgain = false;

  function aepArgs() { return state.project.path ? ["--aep", state.project.path] : []; }

  function refreshInfo() {
    if (infoPending) { infoAgain = true; return; }
    infoPending = true;
    X.cli(["info", "--json"].concat(aepArgs()), function (err, out, json) {
      infoPending = false;
      if (json) { info = json; X.info = json; renderInfo(); X.emit("info", json); }
      else if (err) X.addInfo("Couldn't read the project info: " + err.message, true);
      if (infoAgain) { infoAgain = false; refreshInfo(); }
    });
  }

  function option(sel, value, label) {
    var o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    sel.appendChild(o);
  }

  var MODE_LABELS = { ask: "Ask every time", standard: "Standard (scripts ask)", all: "All AE tools", yolo: "YOLO (nothing asks)" };

  function renderInfo() {
    if (!info) return;
    var perm = $("perm");
    perm.innerHTML = "";
    for (var i = 0; i < info.permissions.modes.length; i++) option(perm, info.permissions.modes[i], MODE_LABELS[info.permissions.modes[i]] || info.permissions.modes[i]);
    perm.value = info.permissions.mode;
    $("perm-help").textContent = info.permissions.help[info.permissions.mode] + (info.project ? "" : " (default for unsaved projects)");
    $("perm-help").title = "In plan mode Claude only looks: edits and scripts wait for the plan to be approved.";
    var folder = info.project ? info.project.dir : (state.project.name ? "Save the project to give it a project folder" : "No project open");
    $("folder").textContent = "‎" + folder;
    $("folder").title = info.project ? "Open " + info.project.dir + " in Finder" : folder;
    $("project-label").textContent = info.project ? info.project.title : (state.project.name ? state.project.name + " (unsaved)" : "");
    $("brief-sub").textContent = info.project ? (info.briefFilled ? "this project" : "empty: fill it!") : "save the project first";
    $("notes-sub").textContent = info.project ? "notes & snapshot" : "save the project first";
    $("open-brief").disabled = !info.project;
    $("open-notes").disabled = !info.project;
    var on = 0, total = 0;
    for (var k = 0; k < info.skills.length; k++) { if (!info.skills[k].available) continue; total++; if (info.skills[k].enabled) on++; }
    $("skills-sub").textContent = on + " of " + total + " on";
  }

  $("folder").addEventListener("click", function () { if (info && info.project) X.openPath(info.project.dir); });

  $("perm").addEventListener("change", function (e) {
    var mode = e.target.value;
    if (mode === "yolo" && !window.confirm("YOLO mode: Claude runs shell commands and edits files without asking. Continue?")) { e.target.value = info.permissions.mode; return; }
    var args = ["permissions", mode, "--json"].concat(info && info.project ? aepArgs() : ["--default"]);
    X.cli(args, function (err, out, json) {
      if (err || !json) { X.toast("Couldn't change permissions: " + (err ? err.message : out), true); return; }
      X.toast("Permissions: " + (MODE_LABELS[json.mode] || json.mode) + (json.default ? " (default)" : " for this project") + ". Applies to new sessions.");
      refreshInfo();
    });
  });

  /* New conversation, or resume the last one in this folder (claude --continue) */
  $("conversation").value = X.pref("conversation") === "resume" ? "resume" : "new";
  $("conversation").addEventListener("change", function (e) { X.pref("conversation", e.target.value); });
  $("start-session").addEventListener("click", function () {
    X.showTab("claude");
    if (X.agent) X.agent.start($("conversation").value === "resume");
  });
  $("open-terminal").addEventListener("click", function () {
    X.cli(["launch", "claude", "--new-window"].concat(aepArgs()), function (err, out) {
      if (err || /\[x\]/.test(out)) X.toast("Couldn't open the terminal: " + (err ? err.message : out), true);
      else X.addInfo(out.split("\n")[0]);
    });
  });

  /* ------------------------------------------------------------------ sessions */

  function renderSessions() {
    var ul = $("sessions");
    ul.innerHTML = "";
    var list = state.sessions.slice().sort(function (a, b) { return b.time - a.time; }).slice(0, 4);
    for (var i = 0; i < list.length; i++) {
      var s = list[i], li = document.createElement("li");
      var pill = document.createElement("span");
      pill.className = "pill " + s.state;
      pill.textContent = s.state === "waiting" ? "needs you" : s.state;
      var b = document.createElement("b");
      b.textContent = s.cwd ? X.path.basename(s.cwd) : "session";
      var t = document.createElement("span");
      t.textContent = s.state === "idle" ? X.ago(s.time) : X.dur(Date.now() - (s.turnStartedAt || s.since));
      li.appendChild(pill);
      li.appendChild(b);
      li.appendChild(t);
      if (s.mode === "plan") { var m = document.createElement("span"); m.className = "pill planning"; m.textContent = "plan mode"; li.appendChild(m); }
      li.title = (s.cwd || "") + (s.message ? "\n" + s.message : "");
      ul.appendChild(li);
    }
  }

  /* ------------------------------------------------------------------ tools */

  var tools = [];
  function loadTools() {
    X.cli(["tools", "--json"], function (err, out, json) {
      if (!json) return;
      tools = json;
      var ro = 0;
      for (var i = 0; i < tools.length; i++) if (tools[i].readOnly) ro++;
      $("tools-count").textContent = tools.length + " tools";
      $("tools-count").title = ro + " of them only look (read-only)";
      renderTools();
    });
  }
  function renderTools() {
    var q = $("tools-search").value.toLowerCase(), ul = $("tools");
    ul.innerHTML = "";
    for (var i = 0; i < tools.length; i++) {
      var t = tools[i];
      if (q && (t.name + " " + t.title + " " + t.description).toLowerCase().indexOf(q) < 0) continue;
      var li = document.createElement("li");
      li.innerHTML = '<span class="cat"></span><b></b> <span class="muted"></span><p></p>';
      li.querySelector(".cat").textContent = t.category + (t.readOnly ? " · read" : "");
      if (t.readOnly) li.querySelector(".cat").classList.add("ro");
      li.querySelector("b").textContent = t.name;
      li.querySelector(".muted").textContent = t.title || "";
      li.querySelector("p").textContent = t.description;
      li.addEventListener("click", function (e) { e.currentTarget.classList.toggle("open"); });
      ul.appendChild(li);
    }
  }
  $("tools-search").addEventListener("input", renderTools);

  /* ------------------------------------------------------------------ sheet (editors) */

  var sheetSave = null;
  function openSheet(title, sub, build, save) {
    $("sheet-title").textContent = title;
    $("sheet-sub").textContent = sub || "";
    $("sheet-body").innerHTML = "";
    build($("sheet-body"));
    sheetSave = save;
    $("sheet-save").hidden = !save;
    $("sheet").hidden = false;
  }
  function closeSheet() { $("sheet").hidden = true; sheetSave = null; }
  $("sheet-close").addEventListener("click", closeSheet);
  $("sheet-save").addEventListener("click", function () { if (sheetSave) sheetSave(); });
  document.addEventListener("keydown", function (e) {
    if ($("sheet").hidden) return;
    if (e.key === "Escape") closeSheet();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && sheetSave) sheetSave();
  });

  function autosize() { this.style.height = "auto"; this.style.height = Math.min(220, Math.max(46, this.scrollHeight + 2)) + "px"; }

  $("open-brief").addEventListener("click", function () {
    if (!state.project.path) { X.toast("Save the project first: the brief lives in .claude/ next to it."); return; }
    X.cli(["brief", "--aep", state.project.path, "--json"], function (err, out, json) {
      if (!json) { X.toast("Couldn't read the brief: " + (err ? err.message : out), true); return; }
      var fields = {};
      openSheet("Project brief", json._file, function (body) {
        var p = document.createElement("div");
        p.className = "hint";
        p.textContent = "What Claude should know about this project. It reads this at the start of every session, and updates it when you describe the style or rhythm in chat.";
        body.appendChild(p);
        var secs = json._sections || [];
        for (var i = 0; i < secs.length; i++) {
          var s = secs[i], d = document.createElement("div");
          d.className = "sec";
          var l = document.createElement("label");
          l.textContent = s.heading;
          var ta = document.createElement("textarea");
          ta.rows = 2;
          ta.placeholder = s.hint || "";
          ta.value = json[s.key] || "";
          ta.addEventListener("input", autosize);
          d.appendChild(l);
          d.appendChild(ta);
          body.appendChild(d);
          fields[s.key] = ta;
          autosize.call(ta);
          if (s.key === "rhythm") {
            /* the tempo: Claude places keyframes on beats (60 / BPM s) */
            var t = document.createElement("div");
            t.className = "sec";
            var tl = document.createElement("label");
            tl.textContent = "Tempo (BPM)";
            var bpm = document.createElement("input");
            bpm.type = "text";
            bpm.placeholder = "Optional, e.g. 120: Claude places keyframes on the beat";
            bpm.value = json.bpm || "";
            t.appendChild(tl);
            t.appendChild(bpm);
            body.appendChild(t);
            fields.bpm = bpm;
          }
        }
      }, function () {
        var patch = {};
        for (var k in fields) if (fields.hasOwnProperty(k)) patch[k] = fields[k].value;
        var tmp = X.path.join(X.ROOT, "launch", "brief-edit.json");
        try {
          X.fs.mkdirSync(X.path.dirname(tmp), { recursive: true });
          X.fs.writeFileSync(tmp, JSON.stringify(patch), "utf8");
        } catch (e) { X.toast("Couldn't save: " + e.message, true); return; }
        X.cli(["brief", "--aep", state.project.path, "--set-file", tmp, "--json"], function (e2, o2, j2) {
          try { X.fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
          if (e2 || !j2) { X.toast("Couldn't save: " + (e2 ? e2.message : o2), true); return; }
          X.toast("Brief saved. Claude reads it at the start of every session.");
          closeSheet();
          refreshInfo();
        });
      });
    });
  });

  /* Notes: the dated conventions Claude keeps in CLAUDE.md (project_notes add_note), editable here, and
     the snapshot of the project it refreshes (read-only). */
  function openNotes() {
    if (!state.project.path) { X.toast("Save the project first: the notes live in .claude/CLAUDE.md next to it."); return; }
    X.cli(["notes", "--aep", state.project.path, "--json"], function (err, out, json) {
      if (!json) { X.toast("Couldn't read the notes: " + (err ? err.message : out), true); return; }
      var rows = [];
      openSheet("Project notes", json._file, function (body) {
        var p = document.createElement("div");
        p.className = "hint";
        p.textContent = "Conventions and decisions Claude keeps for this project, newest last, and the snapshot of the project it refreshes at each session. Empty a note to delete it.";
        body.appendChild(p);
        function noteField(n) {
          var d = document.createElement("div");
          d.className = "sec";
          var l = document.createElement("label");
          l.textContent = n ? "Note" : "New note";
          if (n && n.date) { var w = document.createElement("span"); w.className = "when"; w.textContent = "· " + n.date; l.appendChild(w); }
          var ta = document.createElement("textarea");
          ta.rows = 1;
          ta.placeholder = n ? "" : "A convention Claude should keep, e.g. “Titles enter on the beat”.";
          ta.value = n ? n.text : "";
          ta.addEventListener("input", autosize);
          d.appendChild(l);
          d.appendChild(ta);
          body.appendChild(d);
          rows.push({ date: n ? n.date : null, ta: ta });
          autosize.call(ta);
        }
        for (var i = 0; i < json.notes.length; i++) noteField(json.notes[i]);
        noteField(null);
        if (json.snapshot && json.snapshot.length) {
          for (var k = 0; k < json.snapshot.length; k++) {
            var sn = json.snapshot[k], d = document.createElement("div");
            d.className = "sec";
            var l = document.createElement("label");
            l.textContent = "Snapshot · " + sn.title;
            var w = document.createElement("span");
            w.className = "when";
            w.textContent = "(auto)";
            l.appendChild(w);
            var box = document.createElement("div");
            box.className = "auto-box";
            box.textContent = sn.lines.join("\n");
            d.appendChild(l);
            d.appendChild(box);
            body.appendChild(d);
          }
        }
        var open = document.createElement("button");
        open.className = "link";
        open.textContent = "Open CLAUDE.md in your editor";
        open.addEventListener("click", function () { X.openPath(json._file); });
        body.appendChild(open);
      }, function () {
        var list = [];
        for (var i = 0; i < rows.length; i++) list.push({ date: rows[i].date, text: rows[i].ta.value });
        var tmp = X.path.join(X.ROOT, "launch", "notes-edit.json");
        try {
          X.fs.mkdirSync(X.path.dirname(tmp), { recursive: true });
          X.fs.writeFileSync(tmp, JSON.stringify(list), "utf8");
        } catch (e) { X.toast("Couldn't save: " + e.message, true); return; }
        X.cli(["notes", "--aep", state.project.path, "--set-file", tmp, "--json"], function (e2, o2, j2) {
          try { X.fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
          if (e2 || !j2) { X.toast("Couldn't save: " + (e2 ? e2.message : o2), true); return; }
          X.toast("Notes saved. Claude reads them at the start of every session.");
          closeSheet();
        });
      });
    });
  }
  $("open-notes").addEventListener("click", openNotes);

  function openSkills() {
    X.cli(["skills", "list", "--json"].concat(aepArgs()), function (err, out, json) {
      if (!json) { X.toast("Couldn't list skills: " + (err ? err.message : out), true); return; }
      openSheet("Skills", json.project ? "Copied into " + json.project + "/.claude/skills (Claude Code loads them when useful) and readable with get_skill." : "Save the project to choose skills per project. All available skills are on by default.", function (body) {
        for (var i = 0; i < json.skills.length; i++) {
          (function (s) {
            var row = document.createElement("label");
            row.className = "skill";
            var cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = s.enabled && s.available;
            cb.disabled = !json.project || !s.available;
            /* inactive skills are greyed with an OFF tag */
            function mark() {
              row.classList.toggle("off", !cb.checked);
              row.querySelector(".src").textContent = !s.available ? "not installed" : cb.checked ? s.source : "off";
            }
            cb.addEventListener("change", function () {
              mark();
              X.cli(["skills", cb.checked ? "enable" : "disable", s.name, "--json"].concat(aepArgs()), function (e2, o2, j2) {
                if (!j2) { X.toast("Couldn't change the skill: " + (e2 ? e2.message : o2), true); cb.checked = !cb.checked; mark(); }
                else refreshInfo();
              });
            });
            var txt = document.createElement("div");
            txt.innerHTML = "<b></b><span class=\"src\"></span><p></p>";
            txt.querySelector("b").textContent = s.name;
            txt.querySelector(".src").textContent = s.source;
            txt.querySelector("p").textContent = s.description;
            if (!s.available && s.missing) {
              var req = document.createElement("div");
              req.className = "req";
              req.textContent = "Needs: " + s.missing.join(", ");
              txt.appendChild(req);
            }
            if (s.file) { txt.title = "Click the name to edit " + s.file; txt.querySelector("b").addEventListener("click", function (e) { e.preventDefault(); X.openPath(s.file); }); }
            row.appendChild(cb);
            row.appendChild(txt);
            mark();
            body.appendChild(row);
          })(json.skills[i]);
        }
        var add = document.createElement("div");
        add.className = "row";
        add.innerHTML = '<input type="text" id="new-skill" class="grow" placeholder="New skill name, e.g. logo-reveal"><button type="button" id="new-skill-btn">+ New skill</button>';
        body.appendChild(add);
        var hint = document.createElement("div");
        hint.className = "hint";
        hint.textContent = "A skill is a SKILL.md recipe: when to use it, the steps, the tools and settings that work. Your skills live in your ae-mcp folder and apply to every project; a skill with the same name as a built-in one replaces it.";
        body.appendChild(hint);
        var folder = document.createElement("button");
        folder.className = "link";
        folder.textContent = "Open my skills folder";
        folder.addEventListener("click", function () { try { X.fs.mkdirSync(json.userSkills, { recursive: true }); } catch (e) { /* ignore */ } X.openPath(json.userSkills); });
        body.appendChild(folder);
        $("new-skill-btn").addEventListener("click", function () {
          var name = $("new-skill").value.trim();
          if (!name) return;
          X.cli(["skills", "new", name, "--json"].concat(aepArgs()), function (e3, o3, j3) {
            if (!j3) { X.toast("Couldn't create it: " + (e3 ? e3.message : o3), true); return; }
            X.openPath(j3.file);
            X.toast("Created " + j3.file + ". Describe the technique there; new sessions get it.");
            openSkills();
            refreshInfo();
          });
        });
      }, null);
    });
  }
  $("open-skills").addEventListener("click", openSkills);

  /* ------------------------------------------------------------------ events */

  X.on("project", function () { refreshInfo(); });
  X.on("tick", renderSessions);
  X.on("turnDone", function () { refreshInfo(); });
  X.on("ready", function () { refreshInfo(); loadTools(); });
  X.refreshInfo = refreshInfo;
  X.openSheet = openSheet;
  X.closeSheet = closeSheet;
})();
