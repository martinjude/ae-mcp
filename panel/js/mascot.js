/*
 * Bit: the panel's 8-bit robo-skull, shared with the Illustrator MCP panel (design/panel_ui.ai, Mascot
 * layer). It lives on a 40 x 24 px canvas at 3.5 pt per pixel, left of the status card, and acts out what
 * Claude is doing in After Effects:
 *
 *   off    bridge stopped, powered down        sleep  no client: dim slit eyes, Zzz
 *   idle   waiting, eyes follow the cursor      think  Claude thinking: HUD scan
 *   plan   plan mode: checks off a list         look   inspect tools: target reticle
 *   edit   edit tools: shreds the guitar        render render_composition: watches a pixel progress bar
 *   alert  needs you: jaw drops, red !          happy  turn done: rock horns, sparks
 *   oops   command failed: glitch, lost tooth
 *
 * Interactions: eye tracking, target lock (hover), click to laugh (x3: headbang), pet (wiggle over the
 * dome), grab and drop, bored solo (60 s idle with Claude connected; 5 min without input: dozes), your
 * turn, new comment, and two easter eggs typed with the panel focused: "rock" and "a7x".
 *
 * The art is data (bit-sprites.js, extracted from the design file); this file only composes frames (the
 * render bar is drawn here). Canvas + requestAnimationFrame capped at 30 fps, paused while the panel is
 * hidden: After Effects never runs a script for it. With Animations off (Studio > Connection) or reduced
 * motion, Bit holds the still frame of each mood.
 */
(function () {
  "use strict";
  var X = window.AEMCP, S = window.BIT_SPRITES;
  if (!X || !S) return;
  var $ = X.$, state = X.state;

  var canvas = $("bit"), stage = $("stage");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");

  var P = 3.5;            /* css px per art pixel */
  var HEAD = 2;           /* the canvas has 2 px of headroom above the 40 x 24 art (and 2 below) */
  var ROWS = S.h + 2 * HEAD;
  var FPS = 30;

  /* the skull on the 40 x 24 art, in art pixels: used for hit tests and the eye direction */
  var SKULL = { x0: 15, x1: 33, y0: 2, y1: 19, dome: 9, cx: 24, cy: 10.5 };

  var reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var animate = X.animate() && !(reduce && reduce.matches);
  var mood = "off", moodSince = 0;
  var gag = null, cool = {};
  var lastInput = now(), idleSince = 0;
  var eyes = { dx: 0, dy: 0 };
  var raf = 0, lastFrame = 0, dpr = 1;

  function now() { return (window.performance && performance.now ? performance.now() : Date.now()) / 1000; }

  /* ------------------------------------------------------------------ drawing */

  function resize() {
    dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    var w = Math.round(S.w * P * dpr), h = Math.round(ROWS * P * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function frameParts(key) { return S.frames[key] || S.frames["mood:idle"]; }

  function findPart(key, name) {
    var f = S.frames[key];
    if (!f) return -1;
    for (var i = 0; i < f.length; i++) if (f[i][0] === name) return f[i][1];
    return -1;
  }

  /* snap to device pixels so the art stays crisp at any scale */
  function rect(x, y, w, h) {
    var x0 = Math.round(x * P * dpr), y0 = Math.round(y * P * dpr);
    var x1 = Math.round((x + w) * P * dpr), y1 = Math.round((y + h) * P * dpr);
    if (x1 > x0 && y1 > y0) ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }

  function drawPart(idx, dx, dy, alpha, sy, pivot) {
    var cells = S.parts[idx];
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      ctx.globalAlpha = alpha * (c.length > 5 ? c[5] : 1);
      ctx.fillStyle = S.pal[c[4]];
      var y = c[1], h = c[3];
      if (sy !== 1) { y = pivot + (y - pivot) * sy; h = h * sy; }
      rect(c[0] + dx, y + dy + HEAD, c[2], h);
    }
  }

  /*
   * Draw a frame. m (all optional): swap {part: frameKey} takes that part from another frame, hide {part: 1},
   * off {part: [dx, dy]}, alpha {part: a}, gx/gy move everything, sy stretches the skull from its jaw.
   */
  var BODY = { cranium: 1, jaw: 1, mouth: 1, pupils: 1, "eye glow": 1, tooth: 1, "glitch ghost": 1 };
  function draw(key, m) {
    m = m || {};
    resize();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var parts = frameParts(key).slice();
    if (m.swap) {
      for (var name in m.swap) {
        if (!m.swap.hasOwnProperty(name)) continue;
        var idx = findPart(m.swap[name], name), found = false;
        for (var j = 0; j < parts.length; j++) if (parts[j][0] === name) { parts[j] = idx < 0 ? [name, -1] : [name, idx]; found = true; }
        if (!found && idx >= 0) parts.push([name, idx]);
      }
    }
    var gx = m.gx || 0, gy = m.gy || 0, sy = m.sy || 1;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p[1] < 0 || (m.hide && m.hide[p[0]])) continue;
      var o = (m.off && m.off[p[0]]) || null;
      var a = m.alpha && m.alpha[p[0]] !== undefined ? m.alpha[p[0]] : 1;
      if (a <= 0) continue;
      var body = BODY[p[0]];
      drawPart(p[1], gx + (o ? o[0] : 0), gy + (o ? o[1] : 0), a, body ? sy : 1, SKULL.y1);
    }
    ctx.globalAlpha = 1;
  }

  /*
   * The render mood's progress bar under the jaw (After Effects can't report progress while it renders,
   * so the fill loops): a 1 px grey outline, a 2 px track, the fill and a bright pixel at its head.
   */
  var BAR = { x: 15, y: 21, w: 18, h: 4 };
  function px(x, y, w, h, color) { ctx.globalAlpha = 1; ctx.fillStyle = color; rect(x, y + HEAD, w, h); }
  function drawRenderBar(progress) {
    var b = BAR, inner = b.w - 2, done = Math.max(1, Math.min(inner, Math.round(inner * progress)));
    px(b.x + 1, b.y, b.w - 2, 1, "#6f6f6f");
    px(b.x + 1, b.y + b.h - 1, b.w - 2, 1, "#6f6f6f");
    px(b.x, b.y + 1, 1, b.h - 2, "#6f6f6f");
    px(b.x + b.w - 1, b.y + 1, 1, b.h - 2, "#6f6f6f");
    px(b.x + 1, b.y + 1, inner, b.h - 2, "#1f1f1f");
    px(b.x + 1, b.y + 1, done, b.h - 2, "#4ade80");
    px(b.x + done, b.y + 1, 1, 1, "#b9f5cf");
  }
  function renderProgress(t) { var c = (t % 2.6) / 2.6; return c < 0.85 ? c / 0.85 : 1; }

  /* ------------------------------------------------------------------ helpers for timelines */

  function step(t, period, n) { return Math.floor(t / period) % n; }
  function blinking(t) { return (t % 4.3) > 4.16; }

  /* the eye frames on the sheet are named by direction: eyes:-1,0 looks left, eyes:0,1 looks down... */
  function eyeKey(dx, dy) { return "eyes:" + dx + "," + dy; }
  function lookSwap(dx, dy) { var k = eyeKey(dx, dy); return { pupils: k, "eye glow": k }; }

  /* ------------------------------------------------------------------ moods */

  function moodFrame(t) {
    var k = "mood:" + mood;
    switch (mood) {
      case "off":
        return { k: k };
      case "sleep":
        return { k: k, m: { off: { zzz: [0, -step(t, 0.6, 3)] }, alpha: { zzz: 0.45 + 0.55 * ((t / 0.6) % 1 < 0.8 ? 1 : 0), pupils: 0.55 + 0.25 * Math.sin(t * 1.6) } } };
      case "idle": {
        if (lastInput && t - lastInput > 300 && moodAge(t) > 300) return { k: "mood:sleep", m: { off: { zzz: [0, -step(t, 0.6, 3)] } } };
        var hide = blinking(t) ? { pupils: 1, "eye glow": 1 } : null;
        if (eyes.dx || eyes.dy) return { k: eyeKey(eyes.dx, eyes.dy), m: { hide: hide } };
        return { k: k, m: { hide: hide } };
      }
      case "think":
        return { k: k, m: {
          alpha: { hud: step(t, 0.35, 4) === 3 ? 0.35 : 1 },
          off: { hud: [step(t, 1.4, 2), 0] },
          swap: step(t, 1.2, 2) ? lookSwap(1, -1) : null,
          hide: blinking(t) ? { pupils: 1, "eye glow": 1 } : null,
        } };
      case "plan":
        return { k: k, m: {
          off: { notepad: [0, -step(t, 0.55, 2)] },
          swap: step(t, 0.9, 2) ? lookSwap(1, 1) : null,
        } };
      case "look": {
        var scan = [0, -1, -1, 0, 1, 1][step(t, 0.22, 6)];
        return { k: k, m: { off: { reticle: [scan, 0] }, swap: lookSwap(scan > 0 ? 1 : scan < 0 ? -1 : 0, 0), alpha: { reticle: step(t, 0.18, 6) === 0 ? 0.5 : 1 } } };
      }
      case "edit":
        return { k: "strum:" + (1 + step(t, 0.14, 4)) };
      case "render":
        /* eyes down on the bar, a blink now and then */
        return { k: eyeKey(0, 1), m: { hide: blinking(t) ? { pupils: 1, "eye glow": 1 } : null }, after: function () { drawRenderBar(renderProgress(t)); } };
      case "alert": {
        var shaking = (t % 1.6) < 0.6;
        return { k: k, m: { gx: shaking ? [0, 1, 0, -1][step(t, 0.08, 4)] : 0, alpha: { alert: step(t, 0.4, 2) ? 0.3 : 1 } } };
      }
      case "happy":
        return { k: k, m: { gy: -step(t, 0.3, 2), alpha: { sparks: step(t, 0.15, 3) === 2 ? 0.2 : 1 } } };
      case "oops": {
        var j = [0, 1, -1, 0, 2, -1][step(t, 0.09, 6)];
        return { k: k, m: { off: { "glitch ghost": [j, 0], sweat: [0, step(t, 0.35, 3)] }, alpha: { sweat: step(t, 0.35, 3) === 2 ? 0.4 : 1 } } };
      }
    }
    return { k: k };
  }

  function moodAge(t) { return t - moodSince; }

  /* ------------------------------------------------------------------ interactions (gags) */

  /*
   * A gag is a list of steps: {f: frameKey or fn(ts, tt) -> key, d: seconds (Infinity holds), m: mods or fn}.
   * It plays over the mood, then hands back. Alert, oops and off cancel it.
   */
  function play(name, steps, opts) {
    if (!animate) return false;
    opts = opts || {};
    var t = now();
    if (cool[name] && t < cool[name]) return false;
    if (gag && gag.name === name && !opts.restart) return false;
    gag = { name: name, steps: steps, i: 0, start: t, stepStart: t, onEnd: opts.onEnd || null };
    cool[name] = t + (opts.cooldown || 0);
    if (opts.onStart) opts.onStart();
    paint();
    kick();
    return true;
  }

  function stopGag(name) {
    if (!gag || (name && gag.name !== name)) return;
    var g = gag;
    gag = null;
    idleSince = now();
    if (g.onEnd) g.onEnd();
  }

  function gagFrame(t) {
    while (gag) {
      var s = gag.steps[gag.i];
      if (t - gag.stepStart < s.d) break;
      gag.stepStart += s.d;
      gag.i++;
      if (gag.i >= gag.steps.length) { stopGag(); return null; }
    }
    if (!gag) return null;
    var st = gag.steps[gag.i], ts = t - gag.stepStart, tt = t - gag.start;
    return { k: typeof st.f === "function" ? st.f(ts, tt) : st.f, m: typeof st.m === "function" ? st.m(ts, tt) : st.m };
  }

  function alt(a, b, period) { return function (ts) { return step(ts, period, 2) ? b : a; }; }
  function riff(ts) { return "strum:" + (1 + step(ts, 0.1, 4)); }

  var gagAllowed = { idle: 1, sleep: 1, think: 1, plan: 1, happy: 1, look: 1, edit: 1 };
  function canPlay() { return animate && gagAllowed[mood]; }

  /* 2 · Target lock */
  function targetLock() {
    if (!canPlay() || gag) return;
    play("target-lock", [
      { f: "ix:target-lock:1", d: 0.2 },
      { f: "ix:target-lock:2", d: 0.25 },
      { f: "ix:target-lock:3", d: 3, m: function (ts) { return { alpha: { fx: step(ts, 0.2, 2) && ts < 0.8 ? 0.4 : 1 } }; } },
    ], { cooldown: 2.5, onStart: function () { setTimeout(function () { if (gag && gag.name === "target-lock") X.flashStatus("TARGET ACQUIRED", 1200); }, 450); } });
  }

  /* 3 · Click to laugh; three fast clicks: headbang and a riff */
  var clicks = [];
  function clicked() {
    if (!canPlay()) return;
    var t = now();
    clicks.push(t);
    while (clicks.length && t - clicks[0] > 0.9) clicks.shift();
    if (clicks.length >= 3) {
      clicks = [];
      play("headbang", [{ f: riff, d: 1.8, m: function (ts) { return { gy: step(ts, 0.1, 2) }; } }], { restart: true });
      return;
    }
    play("laugh", [
      { f: "ix:click-to-laugh:1", d: 0.12 },
      { f: alt("ix:click-to-laugh:2", "ix:click-to-laugh:3", 0.14), d: 1.15 },
    ], { restart: true });
  }

  /* 4 · Pet it: wiggle the cursor over the dome */
  var wiggle = { x: null, dir: 0, flips: [] };
  function petMove(x, t) {
    if (wiggle.x === null) { wiggle.x = x; return; }
    var d = x - wiggle.x;
    if (Math.abs(d) < 2) return;
    var dir = d > 0 ? 1 : -1;
    if (wiggle.dir && dir !== wiggle.dir) wiggle.flips.push(t);
    wiggle.dir = dir;
    wiggle.x = x;
    while (wiggle.flips.length && t - wiggle.flips[0] > 1.2) wiggle.flips.shift();
    if (wiggle.flips.length >= 4 && canPlay() && (!gag || gag.name === "target-lock")) {
      wiggle.flips = [];
      play("pet", [
        { f: "ix:pet-it:2", d: 0.35 },
        { f: "ix:pet-it:3", d: 1.7, m: function (ts) { return { off: { fx: [0, -step(ts, 0.3, 3)] }, alpha: { fx: ts > 1.3 ? 0.4 : 1 } }; } },
      ], { restart: true, cooldown: 1 });
    }
  }

  /* 5 · Grab and drop */
  var grab = null; /* {x0, y0, dx, dy, live, vx, vy, release} in art px */
  function grabFrame(t) {
    if (!grab) return null;
    if (grab.release) {
      /* spring back to rest, then a puff of dust */
      var dt = Math.min(0.05, t - grab.last);
      grab.last = t;
      grab.vx += (-120 * grab.dx - 9 * grab.vx) * dt;
      grab.vy += (-120 * grab.dy - 9 * grab.vy) * dt;
      grab.dx += grab.vx * dt;
      grab.dy += grab.vy * dt;
      if (Math.abs(grab.dx) < 0.3 && Math.abs(grab.dy) < 0.3 && Math.abs(grab.vx) + Math.abs(grab.vy) < 2) {
        grab = null;
        play("drop", [{ f: "ix:grab-and-drop:3", d: 0.55 }], { restart: true });
        return null;
      }
      return { k: "ix:grab-and-drop:2", m: { gx: Math.round(grab.dx), gy: Math.round(grab.dy), sy: 1 } };
    }
    return { k: "ix:grab-and-drop:2", m: { gx: Math.round(grab.dx), gy: Math.round(grab.dy), sy: (SKULL.y1 - SKULL.y0 + 2) / (SKULL.y1 - SKULL.y0), hide: { fx: 1 } } };
  }

  /* 6 · Bored solo (60 s idle with an agent connected) */
  function agentConnected() { return !!state.pty || (state.clients && state.clients.length > 0); }
  function boredCheck(t) {
    if (mood !== "idle" || gag || grab || !agentConnected()) return;
    if (t - Math.max(idleSince, moodSince) < 60) return;
    if (lastInput && t - lastInput > 300) return; /* dozing */
    play("bored", [
      { f: "ix:bored-solo:1", d: 1.6, m: function (ts) { return { alpha: { fx: step(ts, 0.3, 4) === 3 ? 0.3 : 1 } }; } },
      { f: alt("ix:bored-solo:2", "ix:bored-solo:3", 0.24), d: 4, m: function (ts) { return { gy: step(ts, 0.24, 2) ? 0 : -1 }; } },
    ], { restart: true });
  }

  /* 7 · Your turn */
  function yourTurn() {
    setTimeout(function () {
      if (!animate || (mood !== "idle" && mood !== "happy" && mood !== "sleep") || grab) return;
      play("your-turn", [
        { f: "ix:your-turn:1", d: 0.45 },
        { f: "ix:your-turn:2", d: 0.6, m: function (ts) { return { gy: step(ts, 0.15, 2) }; } },
        { f: "ix:your-turn:3", d: 1.9 },
      ], { restart: true });
    }, 1600);
  }

  /* 8 · New comment */
  function newComment() {
    if (!animate || mood === "off" || mood === "alert" || grab) return;
    play("new-comment", [
      { f: "ix:new-comment:1", d: 0.4, m: function (ts) { return { off: { pin: [0, Math.min(0, Math.round(-4 + ts * 14))] } }; } },
      { f: "ix:new-comment:2", d: 0.5 },
      { f: "ix:new-comment:3", d: 1, m: function (ts) { return { alpha: { fx: step(ts, 0.2, 2) ? 0.3 : 1 } }; } },
    ], { restart: true });
  }

  /* 9 · rock */
  function rock() {
    if (!animate || mood === "off" || grab) return;
    play("rock", [
      { f: "ix:rock-solo:1", d: 0.8 },
      { f: alt("ix:rock-solo:2", "ix:rock-solo:3", 0.22), d: 4, m: function (ts) { return { alpha: { fire: step(ts, 0.11, 3) === 1 ? 0.6 : 1 }, gy: step(ts, 0.22, 2) ? 0 : -1 }; } },
    ], { restart: true });
  }

  /* 10 · a7x: brows snap into a V, eyes burn, metal wings unfold; holds 4 s, then folds back */
  function a7x() {
    if (!animate || mood === "off" || grab) return;
    var burn = function (ts) { return { alpha: { "eye glow": 0.75 + 0.25 * Math.sin(ts * 18) } }; };
    play("a7x", [
      { f: "ix:wings-of-rage:1", d: 0.55 },
      { f: "ix:wings-of-rage:2", d: 0.35, m: burn },
      { f: "ix:wings-of-rage:3", d: 4, m: burn },
      { f: "ix:wings-of-rage:2", d: 0.35, m: burn },
    ], { restart: true });
  }

  /* ------------------------------------------------------------------ render loop */

  function current(t) {
    var g = grabFrame(t);
    if (g) return g;
    if (gag) {
      var f = gagFrame(t);
      if (f) return f;
    }
    boredCheck(t);
    if (gag) { var f2 = gagFrame(t); if (f2) return f2; }
    return moodFrame(t);
  }

  /* the still frame of each mood (Animations off, reduced motion) */
  function still() {
    if (mood === "edit") return { k: "mood:draw" };
    if (mood === "render") return { k: eyeKey(0, 1), after: function () { drawRenderBar(0.62); } };
    return { k: "mood:" + mood };
  }

  var shown = "";
  function paint() {
    var t = now();
    var f = animate ? current(t) : still();
    shown = f.k;
    draw(f.k, f.m);
    if (f.after) f.after();
  }

  function frame(ts) {
    raf = 0;
    if (!animate || document.hidden) return;
    if (!lastFrame || ts - lastFrame >= 1000 / FPS - 2) {
      lastFrame = ts;
      paint();
    }
    raf = requestAnimationFrame(frame);
  }

  function kick() {
    if (!animate) { paint(); return; }
    if (!raf) raf = requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------ pointer */

  function artPoint(e) {
    var r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / P, y: (e.clientY - r.top) / P };
  }
  function onSkull(p) { return p.x >= SKULL.x0 && p.x <= SKULL.x1 && p.y >= SKULL.y0 && p.y <= SKULL.y1; }

  var hovering = false, press = null;

  document.addEventListener("mousemove", function (e) {
    lastInput = now();
    var p = artPoint(e);
    /* 1 · eye tracking: the pupils follow the cursor anywhere in the panel */
    var ex = p.x > SKULL.cx + 5 ? 1 : p.x < SKULL.cx - 5 ? -1 : 0;
    var ey = p.y > SKULL.cy + 4.5 ? 1 : p.y < SKULL.cy - 4.5 ? -1 : 0;
    eyes.dx = ex; eyes.dy = ey;

    if (press && !grab) {
      if (Math.abs(p.x - press.x) + Math.abs(p.y - press.y) > 1.5 && canPlay()) {
        stopGag();
        grab = { x0: press.x, y0: press.y, dx: 0, dy: 0, vx: 0, vy: 0, release: false, last: now() };
        stage.classList.add("grab");
      }
    }
    if (grab && !grab.release) {
      grab.dx = Math.max(-8, Math.min(8, p.x - grab.x0));
      grab.dy = Math.max(-2, Math.min(4, p.y - grab.y0));
    }

    var over = onSkull(p);
    if (over && !hovering && !press) targetLock();
    if (!over && hovering && gag && gag.name === "target-lock") stopGag("target-lock");
    hovering = over;
    if (over && p.y <= SKULL.dome + 1 && !press) petMove(p.x, now());
    kick();
  });

  /* when the cursor leaves the panel, Bit looks toward the comp viewer (left of a docked panel) */
  document.addEventListener("mouseout", function (e) {
    if (e.relatedTarget) return;
    eyes.dx = -1; eyes.dy = 0;
    if (hovering && gag && gag.name === "target-lock") stopGag("target-lock");
    hovering = false;
  });

  stage.addEventListener("mousedown", function (e) {
    var p = artPoint(e);
    if (!onSkull(p) || e.button !== 0) return;
    e.preventDefault();
    press = p;
  });

  document.addEventListener("mouseup", function () {
    lastInput = now();
    if (grab && !grab.release) {
      grab.release = true;
      grab.last = now();
      stage.classList.remove("grab");
    } else if (press) {
      clicked();
    }
    press = null;
  });

  /* ------------------------------------------------------------------ keyboard easter eggs */

  var typed = "";
  document.addEventListener("keydown", function (e) {
    lastInput = now();
    var tg = e.target || {};
    var tag = (tg.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || tg.isContentEditable) return;
    if (tg.closest && tg.closest("#term")) return;
    if (e.metaKey || e.ctrlKey || e.altKey || !e.key || e.key.length !== 1) return;
    typed = (typed + e.key.toLowerCase()).slice(-8);
    if (/rock$/.test(typed)) { typed = ""; rock(); }
    else if (/a7x$/.test(typed)) { typed = ""; a7x(); }
  });

  /* ------------------------------------------------------------------ events */

  function setAnimate(on) {
    animate = !!on && !(reduce && reduce.matches);
    if (!animate) { gag = null; grab = null; stage.classList.remove("grab"); }
    kick();
  }

  X.on("mood", function (e) {
    var t = now();
    mood = e.m;
    moodSince = t;
    if (mood === "idle") idleSince = t;
    if (gag && (mood === "off" || mood === "alert" || mood === "oops")) stopGag();
    paint(); /* show the new mood right away, not on the next animation frame */
    kick();
  });
  X.on("turnDone", yourTurn);
  X.on("commentAdded", newComment);
  X.on("animate", setAnimate);
  X.on("theme", kick);
  if (reduce && reduce.addEventListener) reduce.addEventListener("change", function () { setAnimate(X.animate()); });
  document.addEventListener("visibilitychange", function () { lastFrame = 0; kick(); });
  window.addEventListener("resize", kick);

  mood = state.mascot || "off";
  moodSince = idleSince = now();
  kick();

  X.bit = { frame: function () { return { mood: mood, frame: shown, gag: gag && gag.name, animate: animate }; }, play: function (name) { var f = { rock: rock, a7x: a7x, "your-turn": yourTurn, "new-comment": newComment, laugh: clicked, "target-lock": targetLock }[name]; if (f) f(); } };
})();
