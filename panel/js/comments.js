/*
 * Comments tab: notes pinned on what is selected in After Effects (a comp, layers, properties, keyframes or
 * project items) for Claude to work on. Adding, replying, resolving and showing a comment's target go
 * through the server CLI (`ae-mcp comments ...`). The list is read straight from the store:
 * .claude/comments.json next to the saved .aep, or <ae-mcp folder>/comments/<name>.json for unsaved projects.
 *
 * The composer reads the selection when the tab opens, when you start typing (if it is a few seconds old)
 * and with "Use selection": never on a timer, so After Effects isn't asked to run scripts in the background.
 */
(function () {
  "use strict";
  var X = window.AEMCP;
  if (!X) return;
  var $ = X.$, state = X.state, fs = X.fs, path = X.path;

  var filter = "open", data = null, lastMtime = 0, lastFile = null, busy = false, replyOpen = null;
  var target = null, targetAt = 0, prevStatus = {};
  var known = null; /* {file, max}: the highest comment number seen, to notice new comments */

  /* Same rule as src/comments-store.ts storeLocation(). */
  function store() {
    var p = state.project.path, name = state.project.name;
    if (!name) return null;
    if (p && /\.aepx?$/i.test(p)) {
      var dir = path.dirname(p);
      if (dir !== path.dirname(dir) && dir !== X.os.homedir()) return { file: path.join(dir, ".claude", "comments.json"), key: path.basename(p) };
    }
    var safe = name.replace(/[\/\\:*?"<>|]+/g, "_").slice(0, 120) || "Untitled";
    return { file: path.join(X.ROOT, "comments", safe + ".json"), key: name };
  }

  function load(force) {
    var s = store();
    if (!s) { data = null; render(); return; }
    var m = 0;
    try { m = fs.statSync(s.file).mtimeMs; } catch (e) { m = -1; }
    if (!force && s.file === lastFile && m === lastMtime) return;
    lastFile = s.file;
    lastMtime = m;
    try {
      var all = JSON.parse(fs.readFileSync(s.file, "utf8"));
      data = (all.projects && all.projects[s.key]) || null;
    } catch (e) { data = null; }
    // celebrate comments Claude just resolved
    var list = data ? data.comments : [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (prevStatus[c.id] === "open" && c.status === "resolved") X.emit("commentResolved", c);
      prevStatus[c.id] = c.status;
    }
    render();
  }

  function run(args, okMsg, cb) {
    if (busy) return;
    busy = true;
    X.cli(["comments"].concat(args, ["--json"], state.project.path ? ["--aep", state.project.path] : []), function (err, out, json) {
      busy = false;
      if (!json || !json.ok) {
        var e = json && json.error ? json.error.message + (json.error.hint ? " " + json.error.hint : "") : (err ? err.message : out);
        X.toast(e, true);
        return;
      }
      if (okMsg) X.toast(okMsg);
      load(true);
      if (cb) cb(json.result);
    });
  }

  function when(iso) {
    var t = Date.parse(iso);
    return isNaN(t) ? "" : X.ago(t);
  }

  function render() {
    var ul = $("comments");
    ul.innerHTML = "";
    var list = data ? data.comments : [];
    var open = 0, ns = [];
    for (var i = 0; i < list.length; i++) { if (list[i].status === "open") open++; ns.push(list[i].n); }
    var count = $("comments-count");
    count.textContent = open ? String(open) : "";
    /* a new comment landed (from the panel or Claude): Bit glances at the tab and the count pops */
    var max = ns.length ? Math.max.apply(null, ns) : 0;
    if (known && known.file === lastFile && max > known.max) {
      count.classList.remove("pop");
      void count.offsetWidth;
      count.classList.add("pop");
      X.emit("commentAdded", { n: max });
    }
    known = { file: lastFile, max: max };
    $("comments-send").disabled = !open;
    var shown = list.filter(function (c) { return filter === "all" || c.status === filter; });
    shown.sort(function (a, b) { return a.status === b.status ? b.n - a.n : (a.status === "open" ? -1 : 1); });
    for (var j = 0; j < shown.length; j++) ul.appendChild(item(shown[j]));
  }

  function kindLabel(k) {
    return { project: "project", item: "item", comp: "comp", layer: "layer", property: "property", keyframe: "keys" }[k] || k || "";
  }

  function item(c) {
    var li = document.createElement("li");
    li.className = "comment" + (c.status === "resolved" ? " resolved" : "");
    li.innerHTML =
      '<div class="pin"></div><div class="comment-body">' +
      '<div class="comment-meta"><span class="on"></span><span class="when"></span></div>' +
      '<div class="comment-text"></div><ul class="replies"></ul>' +
      '<div class="comment-actions"><button data-a="reply" type="button">Reply</button><button data-a="status" type="button"></button><button data-a="delete" type="button">Delete</button></div>' +
      "</div>";
    li.title = "Click to show it in After Effects";
    var pin = li.querySelector(".pin");
    if (c.status === "open") { pin.textContent = c.n; pin.classList.add("unread"); }
    else { pin.classList.add("done"); pin.title = "#" + c.n + " resolved"; }
    var t = c.target || {};
    li.querySelector(".on").textContent = kindLabel(t.kind) + " · " + (t.label || "project");
    li.querySelector(".on").title = t.label || "";
    li.querySelector(".when").textContent = when(c.updated || c.created);
    li.querySelector(".comment-text").textContent = c.text;
    var rl = li.querySelector(".replies");
    for (var i = 0; i < (c.replies || []).length; i++) {
      var r = document.createElement("li");
      r.className = c.replies[i].author;
      r.textContent = c.replies[i].text;
      rl.appendChild(r);
    }
    if (!rl.children.length) rl.remove();
    li.querySelector('[data-a="status"]').textContent = c.status === "open" ? "Resolve" : "Reopen";
    li.addEventListener("click", function (e) {
      var a = e.target.getAttribute && e.target.getAttribute("data-a");
      if (e.target.tagName === "INPUT") return;
      if (a === "status") { e.stopPropagation(); run([c.status === "open" ? "resolve" : "reopen", String(c.n)]); return; }
      if (a === "delete") { e.stopPropagation(); if (window.confirm("Delete comment #" + c.n + "?")) run(["delete", String(c.n)]); return; }
      if (a === "reply") { e.stopPropagation(); replyBox(li, c); return; }
      if (e.target.tagName !== "BUTTON") run(["focus", String(c.n)], null, function (r) { if (r && r.warning) X.toast(r.warning); });
    });
    if (replyOpen === c.id) setTimeout(function () { replyBox(li, c); }, 0);
    return li;
  }

  function replyBox(li, c) {
    if (li.querySelector(".reply-box")) return;
    replyOpen = c.id;
    var box = document.createElement("div");
    box.className = "reply-box";
    box.innerHTML = '<input type="text" placeholder="Reply…"><button type="button">Send</button>';
    li.querySelector(".comment-body").appendChild(box);
    var input = box.querySelector("input");
    input.focus();
    function go() {
      var t = input.value.trim();
      if (!t) return;
      replyOpen = null;
      run(["reply", String(c.n), "--text", t]);
    }
    box.querySelector("button").addEventListener("click", function (e) { e.stopPropagation(); go(); });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); if (e.key === "Escape") { replyOpen = null; box.remove(); } });
  }

  /* ------------------------------------------------------------------ composer */

  function showTarget(message) {
    var el = $("comment-target");
    if (message) { el.textContent = message; return; }
    if (!target) { el.textContent = "Reading the selection…"; return; }
    el.innerHTML = 'On:<span class="kind"></span><b></b>';
    el.querySelector(".kind").textContent = kindLabel(target.kind);
    el.querySelector("b").textContent = target.label || "the project";
    el.title = (target.label || "") + "\nSelect something else in After Effects, then click Use selection.";
  }

  /** Read what is selected in After Effects (one short script). */
  function grab() {
    if (!state.running) { showTarget("Start the bridge (Studio > Connection) to comment on the selection."); return; }
    target = null;
    showTarget();
    X.cli(["comments", "target", "--json"], function (err, out, json) {
      if (!json || !json.ok) {
        showTarget(json && json.error ? json.error.message : "Couldn't read the selection (is the bridge running?)");
        return;
      }
      target = json.result;
      targetAt = Date.now();
      showTarget();
    });
  }
  function grabIfStale() { if (!target || Date.now() - targetAt > 4000) grab(); }

  function add() {
    var text = $("comment-text").value.trim();
    if (!text) { $("comment-text").focus(); return; }
    var args = ["add", "--text", text];
    if (target) {
      var tmp = path.join(X.ROOT, "launch", "comment-target.json");
      try { fs.mkdirSync(path.dirname(tmp), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(target), "utf8"); args.push("--target-file", tmp); } catch (e) { /* the CLI reads the selection itself */ }
    }
    run(args, null, function (r) {
      $("comment-text").value = "";
      X.toast("Comment #" + r.comment.n + " on " + (r.comment.target.label || "the project") + ".");
    });
  }

  $("comment-regrab").addEventListener("click", grab);
  $("comment-add").addEventListener("click", add);
  $("comment-text").addEventListener("focus", grabIfStale);
  $("comment-text").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
    if (e.key === "Escape") e.target.blur();
  });
  $("comments-send").addEventListener("click", function () {
    if (!X.agent) return;
    X.agent.say("Work through the open After Effects comments (list_comments): look at each target, make the change, check it with capture_frame, then resolve_comment with a one-line summary. Ask with reply_comment if one is unclear.");
  });
  var segs = $("comment-filter").querySelectorAll("button");
  for (var i = 0; i < segs.length; i++) {
    segs[i].addEventListener("click", function (e) {
      filter = e.currentTarget.getAttribute("data-f");
      for (var j = 0; j < segs.length; j++) segs[j].classList.toggle("active", segs[j] === e.currentTarget);
      render();
    });
  }

  X.on("project", function () { prevStatus = {}; known = null; target = null; load(true); if (state.tab === "comments") grab(); });
  X.on("tab", function (t) { if (t === "comments") grabIfStale(); });
  X.on("tick", function () { load(false); });
  X.on("ready", function () { load(true); });
})();
