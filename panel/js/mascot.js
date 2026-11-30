/*
 * The robot: an 8-bit After Effects lavender bot that lives on a stage at the top of the panel and acts
 * out what Claude is doing. It is rigged (head, antenna, arms, legs, eyes and props move independently)
 * and animated with springs, squash & stretch, anticipation and overshoot, like a motion designer would.
 *
 *   idle      wanders, looks at your cursor, stretches, hops, polishes keyframes
 *   sleep     no client connected: dozes with Zzz          off   the bridge is stopped
 *   think     paces with a thought bubble                  plan  sketches a storyboard (violet)
 *   look      sweeps a magnifying glass                    edit  hammers a keyframe, sparks fly
 *   render    pushes a progress bar                        alert jumps and waves: Claude needs you
 *   happy     backflip + confetti when a turn ends         oops  dizzy, smoke
 *
 * Every command Claude runs drops a keyframe on the timeline strip under the robot (cyan = looking,
 * orange = editing, green = rendering, red = failed); hover one to read it. Click the robot for a quip.
 * Runs entirely in the panel (canvas + requestAnimationFrame, capped at 30 fps, paused when hidden):
 * After Effects never runs a script for it.
 */
(function () {
  "use strict";
  var X = window.AEMCP;
  if (!X) return;
  var $ = X.$, state = X.state;

  var canvas = $("stage"), wrap = $("stage-wrap");
  var ctx = canvas.getContext("2d");

  /* ------------------------------------------------------------------ palette + art */

  var PAL = {
    k: "#1b1b2f", b: "#9999ff", d: "#605cc8", l: "#c4c4ff", w: "#f4f4fa", y: "#ffd34d", o: "#ff9f43",
    r: "#ff5a5a", g: "#52d273", c: "#5ad1ff", s: "#9696a5", n: "#a86b3c", p: "#b98cff",
  };
  var GRAY = { k: "#2a2a2a", b: "#8a8a8a", d: "#6a6a6a", l: "#a5a5a5", w: "#cfcfcf", y: "#9a9a9a", o: "#9a9a9a", r: "#9a9a9a", g: "#8f8f8f", c: "#9a9a9a", s: "#7a7a7a", n: "#7a7a7a", p: "#9a9a9a" };

  var HEAD = [
    ".kkkkkkkkkkkk.",
    "kllllllllllllk",
    "kbkkkkkkkkkkbk",
    "kbkkkkkkkkkkbk",
    "kbkkkkkkkkkkbk",
    "kbkkkkkkkkkkbk",
    "kbkkkkkkkkkkbk",
    "kbbbbbbbbbbbbk",
    "kddddddddddddk",
    ".kkkkkkkkkkkk.",
  ];
  var BODY = [
    "kkkkkkkkkk",
    "kbbbbbbbbk",
    "kbwwwwwwbk",
    "kbw....wbk",
    "kbwwwwwwbk",
    "kddddddddk",
    ".kkkkkkkk.",
  ];
  var ARM = ["kbk", "kbk", "kbk", "kdk", "kkk"];
  var LEG = ["kdk", "kkk"];
  var EAR = ["s", "s"];
  var HAMMER = [
    ".kkkkk.",
    "kssssk.",
    "kssssk.",
    ".kkkkk.",
    "...n...",
    "...n...",
    "...n...",
    "...n...",
    "...n...",
  ];
  var LENS = [
    ".kkkk.",
    "kcwcck",
    "kwccck",
    "kcccck",
    ".kkkk.",
    "....kk",
    ".....k",
  ];

  /* ------------------------------------------------------------------ helpers */

  var TAU = Math.PI * 2;
  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };
  /* After Effects' easing vocabulary, for the bits that are tweened rather than sprung */
  var ease = {
    easyEase: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    overshoot: function (t) { var c = 1.70158 * 1.5; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    elastic: function (t) { return t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (TAU / 3)) + 1; },
  };
  /* critically-damped-ish spring: s = {v, vel}; returns the new value */
  function spring(s, target, k, damp, dt) {
    var a = (target - s.v) * k - s.vel * damp;
    s.vel += a * dt;
    s.v += s.vel * dt;
    return s.v;
  }
  var sp = function (v) { return { v: v, vel: 0 }; };

  function grid(rows, ox, oy, pal, colorMap) {
    for (var j = 0; j < rows.length; j++) {
      var row = rows[j];
      for (var i = 0; i < row.length; i++) {
        var ch = row.charAt(i);
        if (ch === ".") continue;
        if (colorMap && colorMap[ch]) ch = colorMap[ch];
        ctx.fillStyle = pal[ch] || ch;
        ctx.fillRect(ox + i - 0.02, oy + j - 0.02, 1.04, 1.04);
      }
    }
  }
  function px(x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x - 0.02, y - 0.02, w + 0.04, h + 0.04); }

  /* ------------------------------------------------------------------ stage geometry */

  var W = 300, H = 104, DPR = 1, P = 4, STRIP = 16;
  var compact = false;

  function resize() {
    var r = wrap.getBoundingClientRect();
    DPR = window.devicePixelRatio || 1;
    W = Math.max(120, Math.round(r.width));
    H = Math.max(30, Math.round(r.height));
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    P = compact ? 2 : (H >= 96 ? 4 : 3);
    STRIP = compact ? 9 : 16;
    bot.x = clamp(bot.x || W * 0.25, 30, W - 30);
    draw(0);
  }
  var ground = function () { return H - STRIP - 3; };

  /* ------------------------------------------------------------------ the robot's state */

  var bot = {
    x: 0, tx: null, face: 1, y: 0, vy: 0, airborne: false,
    sx: sp(1), sy: sp(1), lean: sp(0), spin: 0, spinV: 0,
    antenna: sp(0), armL: sp(0.15), armR: sp(-0.15), head: sp(0),
    eyeX: sp(0), eyeY: sp(0), blinkAt: 0, step: 0, sitting: sp(0),
    eyes: "open", mouth: "smile", prop: null, tip: "y", chest: 0,
  };
  var mood = "sleep", moodT = 0, gagAt = 0, gag = null, gagT = 0;
  var particles = [], keys = [], bubble = null, mouse = { x: -1, y: -1, inside: false };
  var renderProgress = 0, sketch = 0, lastHit = 0;

  var QUIPS = [
    "Easy ease!", "Keyframes go brrr", "Pre-comp all the things", "Cmd+Z is my friend", "Need a hand?",
    "Overshoot is life", "Did you save?", "Motion blur ON", "60 fps or bust", "Anchor point centered.",
    "Squash & stretch!", "Nice graph editor", "Let's animate!", "Loop it with loopOut()", "Render time = coffee time",
  ];

  function say(text, ms, kind) { bubble = { text: String(text), until: Date.now() + (ms || 2400), kind: kind || "speech", born: Date.now() }; }

  function jump(power) {
    if (bot.airborne) { bot.vy = Math.min(bot.vy, -power * 0.6); return; }
    bot.sy.v = 0.75; bot.sx.v = 1.2; // anticipation squash
    bot.airborne = true;
    bot.vy = -power;
  }

  /* ------------------------------------------------------------------ particles */

  function burst(type, x, y, n, opts) {
    opts = opts || {};
    for (var i = 0; i < n; i++) {
      var a = opts.angle !== undefined ? opts.angle + rand(-opts.spread || -0.6, opts.spread || 0.6) : rand(0, TAU);
      var s = rand(opts.min || 30, opts.max || 120);
      particles.push({
        type: type, x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0,
        ttl: rand(opts.ttlMin || 0.5, opts.ttlMax || 1.1), rot: rand(0, TAU), vr: rand(-12, 12),
        color: opts.colors ? pick(opts.colors) : "#ffd34d", size: rand(opts.sizeMin || 1.5, opts.sizeMax || 3) * (compact ? 0.6 : 1),
        g: opts.gravity === undefined ? 260 : opts.gravity, text: opts.text,
      });
    }
    if (particles.length > 220) particles.splice(0, particles.length - 220);
  }

  function stepParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.life += dt;
      if (p.life > p.ttl) { particles.splice(i, 1); continue; }
      p.vy += p.g * dt;
      p.vx *= 1 - 1.2 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
  }

  function drawParticles() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i], t = p.life / p.ttl, a = 1 - t;
      ctx.save();
      ctx.globalAlpha = clamp(a * 1.4, 0, 1);
      ctx.translate(p.x, p.y);
      if (p.type === "confetti") { ctx.rotate(p.rot); ctx.fillStyle = p.color; ctx.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size); }
      else if (p.type === "spark") { ctx.fillStyle = p.color; var s = p.size * (1 - t * 0.6); ctx.fillRect(-s / 2, -s / 2, s, s); }
      else if (p.type === "smoke") { ctx.fillStyle = "rgba(150,150,165," + (0.55 * a) + ")"; ctx.beginPath(); ctx.arc(0, 0, p.size * (1 + t * 2.5), 0, TAU); ctx.fill(); }
      else if (p.type === "text") {
        ctx.fillStyle = p.color; ctx.font = "bold " + Math.round(p.size * 4) + "px Menlo, monospace"; ctx.textAlign = "center";
        ctx.fillText(p.text, 0, 0);
      } else if (p.type === "diamond") {
        ctx.rotate(Math.PI / 4 + p.rot * 0.2); ctx.fillStyle = p.color; ctx.fillRect(-p.size, -p.size, p.size * 2, p.size * 2);
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------ keyframe strip */

  var KEY_COLORS = { look: "#5ad1ff", edit: "#ff9f43", render: "#52d273", fail: "#ff5a5a" };
  var STRIP_SPEED = 9; // px per second: time flows to the left

  function addKey(kind, label, ok) {
    keys.push({ t: Date.now(), kind: ok === false ? "fail" : kind, label: label, born: Date.now() });
    if (keys.length > 80) keys.shift();
  }

  function keyX(k, now) { return W - 10 - (now - k.t) / 1000 * STRIP_SPEED; }

  function drawStrip(now) {
    var y0 = H - STRIP, mid = y0 + STRIP / 2;
    var css = getComputedStyle(document.documentElement);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0, y0, W, STRIP);
    ctx.strokeStyle = "rgba(128,128,128,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = W - 10 - ((now / 1000 * STRIP_SPEED) % 30); x > 0; x -= 30) { ctx.moveTo(Math.round(x) + 0.5, y0); ctx.lineTo(Math.round(x) + 0.5, y0 + (compact ? 3 : 5)); }
    ctx.stroke();
    // playhead (the present)
    ctx.fillStyle = css.getPropertyValue("--accent-ae") || "#9999ff";
    ctx.fillRect(W - 11, y0, 2, STRIP);
    var r = compact ? 2.5 : 4;
    for (var i = keys.length - 1; i >= 0; i--) {
      var k = keys[i], kx = keyX(k, now);
      if (kx < -10) { keys.splice(i, 1); continue; }
      var age = (now - k.born) / 1000, s = age < 0.45 ? ease.overshoot(clamp(age / 0.45, 0, 1)) : 1;
      var hover = mouse.inside && Math.abs(mouse.x - kx) < r + 2 && mouse.y > y0;
      ctx.save();
      ctx.translate(kx, mid);
      ctx.rotate(Math.PI / 4);
      ctx.scale(s * (hover ? 1.4 : 1), s * (hover ? 1.4 : 1));
      ctx.fillStyle = "#1b1b2f";
      ctx.fillRect(-r - 1, -r - 1, 2 * r + 2, 2 * r + 2);
      ctx.fillStyle = KEY_COLORS[k.kind] || KEY_COLORS.edit;
      ctx.fillRect(-r, -r, 2 * r, 2 * r);
      ctx.restore();
    }
  }

  function keyAt(mx, my) {
    if (my < H - STRIP) return null;
    var now = Date.now(), best = null, bd = 7;
    for (var i = 0; i < keys.length; i++) { var d = Math.abs(keyX(keys[i], now) - mx); if (d < bd) { bd = d; best = keys[i]; } }
    return best;
  }

  /* ------------------------------------------------------------------ moods */

  function setMood(m, prev) {
    if (m === mood) return;
    mood = m;
    moodT = 0;
    gag = null;
    bot.prop = null;
    var gx = bot.x, gy = ground() - 26 * P;
    if (m === "happy") {
      jump(compact ? 160 : 280);
      bot.spinV = bot.face * TAU * 1.6; // backflip
      burst("confetti", gx, gy, compact ? 24 : 48, { colors: ["#ff9f43", "#5ad1ff", "#ffd34d", "#52d273", "#e040fb", "#9999ff"], min: 60, max: 200, angle: -Math.PI / 2, spread: 1.3, ttlMin: 0.9, ttlMax: 1.8, gravity: 220 });
      say(pick(["Done! Your turn.", "Ta-da!", "Nailed it.", "Rendered with love"]), 2600);
    } else if (m === "alert") {
      jump(compact ? 120 : 200);
      say("Need you in the Claude tab!", 4000, "alert");
    } else if (m === "oops") {
      burst("smoke", gx, gy + 8 * P, 8, { min: 10, max: 40, angle: -Math.PI / 2, spread: 1, gravity: -40, sizeMin: 3, sizeMax: 5, ttlMin: 0.8, ttlMax: 1.4 });
      bot.sx.vel = 6;
      say(pick(["Oops!", "Hmm, that failed.", "Retrying…"]), 1800);
    } else if (m === "edit") {
      bot.armR.v = -2.6; // wind-up (anticipation)
    } else if (m === "plan") {
      sketch = 0;
      say("Planning…", 1600, "thought");
    } else if (m === "think" && prev !== "edit" && prev !== "look") {
      say("Hmm…", 1200, "thought");
    } else if (m === "sleep" && prev && prev !== "off") {
      say("Zzz… (no client)", 1500);
    } else if (m === "idle" && (prev === "sleep" || prev === "off")) {
      jump(compact ? 100 : 170);
      say(pick(["Hi!", "Ready!", "Let's animate!"]), 1600);
    }
  }

  function startGag() {
    var gags = ["wander", "wander", "stretch", "look", "hop", "polish", "wave"];
    gag = pick(gags);
    gagT = 0;
    if (gag === "wander") bot.tx = rand(W * 0.12, W * 0.78);
    if (gag === "hop") jump(compact ? 90 : 150);
    if (gag === "wave" && !mouse.inside) gag = "stretch";
    if (gag === "polish" && !keys.length) gag = "look";
  }

  /* ------------------------------------------------------------------ simulation */

  function update(dt, now) {
    moodT += dt;
    var g = ground();
    var homeX = W * (compact ? 0.18 : 0.26);
    var armL = 0.15, armR = -0.15, lean = 0, sit = 0, head = 0, eyeTX = 0, eyeTY = 0;
    bot.eyes = "open"; bot.mouth = "smile"; bot.tip = "y";

    // cursor tracking
    if (mouse.inside || mouse.doc) {
      var hx = bot.x, hy = g - 20 * P;
      eyeTX = clamp((mouse.x - hx) / 60, -1, 1);
      eyeTY = clamp((mouse.y - hy) / 60, -1, 1);
    }

    switch (mood) {
      case "off":
        sit = 1; bot.eyes = "closed"; bot.mouth = "flat"; eyeTX = 0; eyeTY = 0; bot.tx = null;
        break;
      case "sleep":
        sit = 1; bot.eyes = "closed"; bot.mouth = "flat"; eyeTX = 0; eyeTY = 0;
        armL = 0.5; armR = -0.5; head = Math.sin(now / 900) * 0.06;
        if (Math.floor(moodT / 1.4) !== Math.floor((moodT - dt) / 1.4)) {
          burst("text", bot.x + 9 * P, g - 22 * P, 1, { text: pick(["z", "Z"]), colors: ["#9aa4b2"], angle: -Math.PI / 2.6, spread: 0.2, min: 14, max: 22, gravity: -6, ttlMin: 1.8, ttlMax: 2.4, sizeMin: 2.2, sizeMax: 3.2 });
        }
        bot.tip = Math.sin(now / 600) > 0 ? "y" : "o";
        break;
      case "idle":
        if (!gag && now > gagAt) startGag();
        if (gag) {
          gagT += dt;
          if (gag === "stretch") { armL = 2.7; armR = -2.7; bot.mouth = "o"; if (gagT > 1.4) gag = null; }
          else if (gag === "look") { eyeTX = Math.sin(gagT * 3) ; head = Math.sin(gagT * 3) * 0.12; if (gagT > 2) gag = null; }
          else if (gag === "hop") { if (gagT > 0.8) gag = null; }
          else if (gag === "wave") { armR = -2.4 + Math.sin(gagT * 14) * 0.5; bot.eyes = "happy"; if (gagT > 1.3) gag = null; }
          else if (gag === "polish") {
            var k = keys[keys.length - 1], kx = k ? keyX(k, Date.now()) : W * 0.6;
            bot.tx = clamp(kx - 10 * P, 20, W - 20);
            if (Math.abs(bot.x - bot.tx) < 3) { armR = -1.2 + Math.sin(gagT * 18) * 0.35; bot.mouth = "o"; if (Math.random() < dt * 8) burst("spark", kx, H - STRIP / 2, 1, { colors: ["#fff", "#ffd34d"], min: 10, max: 40, gravity: 40, ttlMin: 0.3, ttlMax: 0.6 }); }
            if (gagT > 3.2) gag = null;
          } else if (gag === "wander") { if (bot.tx === null || gagT > 6) gag = null; }
          if (!gag) gagAt = now + rand(3500, 8000);
        } else if (Math.abs(bot.x - homeX) > W * 0.6) bot.tx = homeX;
        bot.tip = Math.sin(now / 700) > 0.6 ? "o" : "y";
        break;
      case "think":
        var pace = Math.sin(moodT * 0.9);
        bot.tx = homeX + pace * Math.min(60, W * 0.15);
        armL = 0.4; armR = -2.2; head = 0.12; eyeTX = 0.6; eyeTY = -1; bot.mouth = "flat";
        bot.tip = Math.floor(now / 300) % 2 ? "c" : "y";
        if (!bubble || bubble.kind !== "thought") say("…", 900, "thought");
        break;
      case "plan":
        bot.tx = homeX;
        armR = -1.3 + Math.sin(moodT * 9) * 0.25; armL = 0.3; lean = 0.05; eyeTX = 1; eyeTY = 0.3; bot.face = 1;
        bot.tip = "p"; bot.mouth = "flat";
        sketch = Math.min(1, sketch + dt * 0.18);
        if (Math.random() < dt * 2) burst("spark", bot.x + 18 * P, g - 14 * P, 1, { colors: ["#b98cff", "#e0c8ff"], min: 10, max: 30, gravity: -20, ttlMin: 0.4, ttlMax: 0.8 });
        break;
      case "look":
        var sweep = Math.sin(moodT * 2.6);
        bot.prop = "lens"; armR = -1.6 + sweep * 0.5; armL = 0.2; lean = sweep * 0.06; eyeTX = 0.4 + sweep * 0.6; eyeTY = 0.4;
        bot.mouth = "o"; bot.tip = "c";
        if (moodT < 0.05) bot.tx = clamp(bot.x + rand(-40, 40), 30, W * 0.75);
        break;
      case "edit":
        bot.prop = "hammer"; bot.tip = "o";
        var cyc = (moodT * 2.6) % 1; // one swing every ~0.38s
        armR = cyc < 0.55 ? -2.6 + ease.easyEase(cyc / 0.55) * 0.2 : -2.4 + ease.overshoot(clamp((cyc - 0.55) / 0.3, 0, 1)) * 2.3;
        armL = 0.5; lean = 0.08; eyeTX = 1; eyeTY = 0.8; bot.mouth = "grin"; bot.face = 1;
        if (cyc > 0.8 && now - lastHit > 300) {
          lastHit = now;
          var hitX = bot.x + 12 * P, hitY = g;
          burst("spark", hitX, hitY, compact ? 4 : 8, { colors: ["#ffd34d", "#ff9f43", "#ffffff"], min: 40, max: 140, angle: -Math.PI / 2, spread: 1.2, ttlMin: 0.25, ttlMax: 0.5 });
          bot.sy.vel -= 1.5; bot.chest = 1;
        }
        break;
      case "render":
        bot.tx = homeX; armL = -1.4; armR = -1.4; lean = 0.18; bot.face = 1; bot.mouth = "grin"; bot.tip = "g"; eyeTX = 1;
        renderProgress = (renderProgress + dt * 0.35) % 1;
        bot.step += dt * 8;
        break;
      case "alert":
        if (!bot.airborne && moodT > 0.2) jump(compact ? 110 : 190);
        armL = 2.6 + Math.sin(now / 70) * 0.4; armR = -2.6 - Math.sin(now / 70) * 0.4;
        bot.eyes = "wide"; bot.mouth = "o"; bot.tip = Math.floor(now / 150) % 2 ? "r" : "y"; eyeTX = 0; eyeTY = 0.5;
        break;
      case "happy":
        bot.eyes = "happy"; bot.mouth = "grin"; armL = 2.5 + Math.sin(now / 90) * 0.3; armR = -2.5 - Math.sin(now / 90) * 0.3; bot.tip = "g";
        if (moodT > 1.2 && !bot.airborne && Math.random() < dt * 1.5) jump(compact ? 70 : 120);
        break;
      case "oops":
        bot.eyes = "x"; bot.mouth = "flat"; head = Math.sin(now / 80) * 0.15; armL = 1.2; armR = -1.2; bot.tip = "r";
        if (Math.random() < dt * 4) burst("smoke", bot.x + rand(-4, 4) * P, g - 24 * P, 1, { min: 5, max: 20, angle: -Math.PI / 2, spread: 0.6, gravity: -30, sizeMin: 2, sizeMax: 4, ttlMin: 0.8, ttlMax: 1.2 });
        break;
    }

    // walking
    var walking = false;
    if (bot.tx !== null && mood !== "off" && mood !== "sleep") {
      var dx = bot.tx - bot.x, speed = (mood === "think" ? 26 : 46) * (compact ? 0.6 : 1);
      if (Math.abs(dx) > 1.5) {
        bot.x += clamp(dx, -speed * dt, speed * dt);
        if (mood !== "edit" && mood !== "plan" && mood !== "render") bot.face = dx > 0 ? 1 : -1;
        bot.step += dt * 10;
        walking = true;
        lean += 0.06 * bot.face;
        if (mood === "idle" && !gag) { armL = 0.15 + Math.sin(bot.step) * 0.5; armR = -0.15 - Math.sin(bot.step) * 0.5; }
      } else if (mood === "idle" || mood === "look") bot.tx = null;
    }
    bot.x = clamp(bot.x, 7 * P + 4, W - 7 * P - 4);

    // gravity + squash & stretch
    if (bot.airborne) {
      bot.vy += 900 * dt;
      bot.y += bot.vy * dt;
      bot.sy.v = clamp(1 + Math.abs(bot.vy) / 1400, 0.8, 1.25);
      bot.sx.v = 2 - bot.sy.v;
      if (bot.y >= 0) {
        bot.y = 0; bot.airborne = false;
        var impact = clamp(bot.vy / 900, 0, 0.45);
        bot.sy.v = 1 - impact; bot.sx.v = 1 + impact; bot.vy = 0;
        if (impact > 0.15 && !compact) burst("smoke", bot.x, g, 4, { min: 20, max: 50, angle: 0, spread: Math.PI, gravity: 0, sizeMin: 1.5, sizeMax: 2.5, ttlMin: 0.3, ttlMax: 0.5 });
      }
    }
    spring(bot.sx, 1, 180, 9, dt);
    spring(bot.sy, 1, 180, 9, dt);
    if (bot.spinV) {
      bot.spin += bot.spinV * dt;
      if (!bot.airborne) { bot.spin = 0; bot.spinV = 0; }
    }
    // breathing
    var breathe = Math.sin(now / (mood === "sleep" || mood === "off" ? 900 : 500)) * 0.015;

    spring(bot.armL, armL, 120, 12, dt);
    spring(bot.armR, armR, mood === "edit" ? 400 : 120, mood === "edit" ? 16 : 12, dt);
    spring(bot.lean, lean, 60, 10, dt);
    spring(bot.head, head, 80, 10, dt);
    spring(bot.sitting, sit, 40, 10, dt);
    spring(bot.eyeX, eyeTX, 90, 14, dt);
    spring(bot.eyeY, eyeTY, 90, 14, dt);
    // antenna: follow-through against the body's motion
    var drive = -bot.lean.vel * 0.6 - (walking ? bot.face * 0.25 : 0) - bot.vy * 0.0006 + Math.sin(now / 400) * 0.03;
    spring(bot.antenna, drive, 70, 4, dt);
    bot.breathe = breathe;
    bot.walking = walking;
    bot.chest = Math.max(0, bot.chest - dt * 3);

    // blinking
    if (now > bot.blinkAt) bot.blinkAt = now + rand(2200, 5200);
    if (bot.eyes === "open" && bot.blinkAt - now < 110) bot.eyes = "closed";
  }

  /* ------------------------------------------------------------------ drawing */

  function drawEyes(pal) {
    // visor area: head cols 2..11, rows 2..6 (head origin at -7, -19)
    var ex = Math.round(clamp(bot.eyeX.v, -1, 1)), ey = Math.round(clamp(bot.eyeY.v, -1, 1));
    var c = mood === "plan" ? "#c9a8ff" : mood === "alert" || mood === "oops" ? "#ff8080" : pal.c;
    var L = -7 + 4 + ex, R = -7 + 8 + ex, T = -19 + 3 + ey;
    if (bot.eyes === "closed") { px(L, T + 1, 2, 1, c); px(R, T + 1, 2, 1, c); }
    else if (bot.eyes === "happy") { px(L - 1 + 1, T + 1, 1, 1, c); px(L + 1, T, 1, 1, c); px(L + 2, T + 1, 1, 1, c); px(R, T + 1, 1, 1, c); px(R + 1, T, 1, 1, c); px(R + 2, T + 1, 1, 1, c); }
    else if (bot.eyes === "x") { var xs = [L, R]; for (var i = 0; i < 2; i++) { px(xs[i], T, 1, 1, c); px(xs[i] + 2, T, 1, 1, c); px(xs[i] + 1, T + 1, 1, 1, c); px(xs[i], T + 2, 1, 1, c); px(xs[i] + 2, T + 2, 1, 1, c); } }
    else if (bot.eyes === "wide") { px(L, T - 1, 2, 3, c); px(R, T - 1, 2, 3, c); px(L, T - 1, 1, 1, "#fff"); px(R, T - 1, 1, 1, "#fff"); }
    else { px(L, T, 2, 2, c); px(R, T, 2, 2, c); px(L, T, 1, 1, "#ffffff"); px(R, T, 1, 1, "#ffffff"); }
    // mouth on the visor's bottom row
    var my = -19 + 6, mx = -1 + Math.round(ex * 0.5);
    if (bot.mouth === "smile") { px(mx - 1, my - 1, 1, 1, c); px(mx, my, 2, 1, c); px(mx + 2, my - 1, 1, 1, c); }
    else if (bot.mouth === "grin") { px(mx - 1, my - 1, 4, 1, c); px(mx, my, 2, 1, c); }
    else if (bot.mouth === "o") { px(mx, my - 1, 2, 2, c); }
    else { px(mx, my, 2, 1, c); }
  }

  function drawArm(ang, sx, pal, prop) {
    ctx.save();
    ctx.translate(sx, -8);
    ctx.rotate(ang);
    grid(ARM, -1.5, 0, pal);
    if (prop === "hammer") { ctx.save(); ctx.translate(0, 5); ctx.rotate(Math.PI); grid(HAMMER, -3.5, -1, pal); ctx.restore(); }
    else if (prop === "lens") { ctx.save(); ctx.translate(0, 5); ctx.rotate(-ang * 0.6); grid(LENS, -3, -2, pal); ctx.restore(); }
    ctx.restore();
  }

  function drawRobot(now) {
    var pal = mood === "off" ? GRAY : PAL;
    var g = ground();
    var sit = bot.sitting.v;
    ctx.save();
    ctx.translate(Math.round(bot.x), g + bot.y);
    ctx.scale(P, P);
    // shadow
    ctx.fillStyle = "rgba(0,0,0," + (0.25 * clamp(1 + bot.y / 120, 0.2, 1)) + ")";
    ctx.beginPath();
    ctx.ellipse(0, -bot.y / P + 0.5, 7 * clamp(1 + bot.y / 200, 0.4, 1), 1.3, 0, 0, TAU);
    ctx.fill();
    // whole-body transforms: squash from the feet, lean, flip, spin around the belly
    ctx.scale(bot.face * bot.sx.v * (1 - bot.breathe), bot.sy.v * (1 + bot.breathe) * (1 - sit * 0.12));
    ctx.rotate(bot.lean.v);
    if (bot.spin) { ctx.translate(0, -12); ctx.rotate(bot.spin); ctx.translate(0, 12); }
    // legs
    var lift = bot.walking ? Math.sin(bot.step) : 0;
    grid(LEG, -4, -2 - Math.max(0, lift) * (1 - sit), pal);
    grid(LEG, 1, -2 - Math.max(0, -lift) * (1 - sit), pal);
    // back arm, body, front arm
    drawArm(bot.armL.v, -5.5, pal, null);
    var chest = { ".": bot.chest > 0.3 ? "y" : (Math.floor(now / 500) % 2 ? "g" : "c") };
    grid(BODY, -5, -9, pal, chest);
    ctx.save();
    ctx.translate(0, -9);
    ctx.rotate(bot.head.v);
    ctx.translate(0, 9);
    // antenna
    ctx.save();
    ctx.translate(0, -19);
    ctx.rotate(bot.antenna.v);
    px(-0.5, -3, 1, 3, pal.k);
    px(-1, -5, 2, 2, pal[bot.tip] || bot.tip);
    ctx.restore();
    grid(HEAD, -7, -19, pal);
    grid(EAR, -8, -15, pal); grid(EAR, 7, -15, pal);
    drawEyes(pal);
    ctx.restore();
    drawArm(bot.armR.v, 5.5, pal, bot.prop);
    ctx.restore();
  }

  function drawScenery(now) {
    var g = ground(), u = P;
    if (mood === "plan") {
      // storyboard easel, sketched progressively
      var ex = bot.x + 11 * u, ey = g - 17 * u, w = 14 * u, h = 10 * u;
      ctx.fillStyle = "#1b1b2f";
      ctx.fillRect(ex + 2 * u, g - 7 * u, u, 7 * u);
      ctx.fillRect(ex + w - 3 * u, g - 7 * u, u, 7 * u);
      ctx.fillRect(ex - u, ey - u, w + 2 * u, h + 2 * u);
      ctx.fillStyle = "#f4f4fa";
      ctx.fillRect(ex, ey, w, h);
      ctx.strokeStyle = "#b98cff";
      ctx.lineWidth = Math.max(1, u * 0.5);
      ctx.beginPath();
      var segs = 5, done = sketch * segs;
      for (var i = 0; i < segs; i++) {
        var f = clamp(done - i, 0, 1);
        if (f <= 0) break;
        var cx = ex + u + (i % 3) * (w / 3), cy = ey + u + Math.floor(i / 3) * (h / 2);
        ctx.moveTo(cx, cy + h * 0.3);
        ctx.lineTo(cx + (w / 3 - 2 * u) * f, cy + h * 0.3 - Math.sin(f * 3) * u);
        ctx.strokeRect(cx, cy, (w / 3 - 2 * u) * f, h / 2 - 2 * u);
      }
      ctx.stroke();
    }
    if (mood === "render") {
      var bx = bot.x + 9 * u, by = g - 6 * u, bw = Math.min(26 * u, W - bx - 14), bh = 4 * u;
      ctx.fillStyle = "#1b1b2f";
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = "#52d273";
      ctx.fillRect(bx, by, bw * ease.easyEase(renderProgress), bh);
      if (!compact) { ctx.fillStyle = "#fff"; ctx.font = "bold " + Math.round(2.4 * u) + "px Menlo, monospace"; ctx.textAlign = "center"; ctx.fillText(Math.round(renderProgress * 100) + "%", bx + bw / 2, by + bh - u * 0.9); }
    }
  }

  function wrapText(text, maxW) {
    var words = text.split(" "), lines = [], cur = "";
    for (var i = 0; i < words.length; i++) {
      var t = cur ? cur + " " + words[i] : words[i];
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = words[i]; }
      else cur = t;
    }
    if (cur) lines.push(cur);
    if (lines.length > 2) { lines = lines.slice(0, 2); lines[1] = lines[1].replace(/.{0,2}$/, "…"); }
    return lines;
  }

  function drawBubble(now) {
    if (!bubble) return;
    if (now > bubble.until) { bubble = null; return; }
    var age = (now - bubble.born) / 1000, s = ease.overshoot(clamp(age / 0.3, 0, 1)), fade = clamp((bubble.until - now) / 250, 0, 1);
    var fs = compact ? 9 : 10;
    ctx.save();
    ctx.font = "600 " + fs + "px -apple-system, BlinkMacSystemFont, sans-serif";
    var text = bubble.kind === "thought" && bubble.text === "…" ? ["", ".", "..", "..."][Math.floor(now / 300) % 4] || "." : bubble.text;
    var lines = wrapText(text, compact ? 150 : Math.min(190, W * 0.55));
    var tw = 0;
    for (var i = 0; i < lines.length; i++) tw = Math.max(tw, ctx.measureText(lines[i]).width);
    var bw = Math.max(tw + 12, 22), bh = lines.length * (fs + 2) + 8;
    var headTop = ground() + bot.y - 26 * P;
    var bx = clamp(bot.x + 6 * P, 4, W - bw - 4), by = compact ? 2 : clamp(headTop - bh + 4, 2, H - bh - STRIP - 4);
    if (compact) bx = clamp(bot.x + 9 * P, 4, W - bw - 4);
    ctx.globalAlpha = fade;
    ctx.translate(bx + bw / 2, by + bh);
    ctx.scale(s, s);
    ctx.translate(-(bx + bw / 2), -(by + bh));
    var fill = bubble.kind === "alert" ? "#ff5a5a" : "#ffffff", ink = bubble.kind === "alert" ? "#ffffff" : "#1b1b2f";
    ctx.fillStyle = fill;
    ctx.strokeStyle = "#1b1b2f";
    ctx.lineWidth = 1.5;
    roundRect(bx, by, bw, bh, bubble.kind === "thought" ? bh / 2 : 5);
    ctx.fill();
    ctx.stroke();
    if (!compact) {
      if (bubble.kind === "thought") {
        ctx.beginPath(); ctx.arc(bot.x + 5 * P, by + bh + 5, 2.5, 0, TAU); ctx.fill(); ctx.stroke();
      } else {
        ctx.beginPath();
        var tx = clamp(bot.x + 4 * P, bx + 4, bx + bw - 10);
        ctx.moveTo(tx, by + bh - 0.5); ctx.lineTo(tx - 3, by + bh + 6); ctx.lineTo(tx + 6, by + bh - 0.5);
        ctx.fill(); ctx.stroke();
        ctx.fillRect(tx - 0.5, by + bh - 2, 6, 2.5);
      }
    }
    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    for (var j = 0; j < lines.length; j++) ctx.fillText(lines[j], bx + 6, by + 4 + j * (fs + 2));
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(now) {
    now = now || Date.now();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    drawStrip(now);
    drawScenery(now);
    drawRobot(now);
    drawParticles();
    drawBubble(now);
  }

  /* ------------------------------------------------------------------ loop */

  var animate = X.pref("animate") !== "0";
  var last = 0, raf = 0;
  function frame(t) {
    raf = 0;
    if (!animate || document.hidden) { draw(); return; }
    var dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 30;
    if (t - last >= 30) { // ~30 fps is plenty for pixel art and keeps the CPU quiet
      last = t;
      var now = Date.now();
      update(dt, now);
      stepParticles(dt);
      draw(now);
    }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }

  /* ------------------------------------------------------------------ events */

  X.on("mood", function (e) { setMood(e.m, e.prev); kick(); });
  X.on("call", function (c) {
    var kind = c.kind === "inspect" ? "look" : c.kind === "render" ? "render" : "edit";
    addKey(kind, c.label, c.ok);
    if (c.label && (c.kind !== "inspect" || Math.random() < 0.4)) say(c.label, 1800);
    kick();
  });
  X.on("busy", function (b) { if (b && b.kind !== "inspect") burst("diamond", W - 10, H - STRIP / 2, 3, { colors: [KEY_COLORS.edit], min: 20, max: 60, angle: -Math.PI / 2, spread: 0.8, ttlMin: 0.3, ttlMax: 0.6, gravity: 200, sizeMin: 1.5, sizeMax: 2.5 }); });
  X.on("commentAdded", function () { jump(compact ? 80 : 140); say("Noted! Send it to Claude when you're ready.", 2400); kick(); });
  X.on("commentResolved", function (c) {
    jump(compact ? 100 : 170);
    burst("spark", bot.x, ground() - 26 * P, 14, { colors: ["#52d273", "#ffffff", "#ffd34d"], min: 40, max: 140, ttlMin: 0.4, ttlMax: 0.9 });
    say("Comment " + (c && c.n ? "#" + c.n + " " : "") + "done ✓", 2400);
    kick();
  });
  X.on("tab", function (t) {
    var was = compact;
    compact = t === "claude";
    if (was !== compact) { setTimeout(resize, 220); jump(compact ? 60 : 120); }
    kick();
  });
  X.on("animate", function (on) { animate = on; kick(); });
  X.on("theme", function () { draw(); });

  wrap.addEventListener("mousemove", function (e) {
    var r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.inside = true;
    var k = keyAt(mouse.x, mouse.y);
    canvas.title = k ? (k.kind === "fail" ? "Failed: " : "") + k.label + " (" + X.ago(k.t) + ")" : "";
    canvas.style.cursor = overBot(mouse.x, mouse.y) ? "pointer" : "default";
  });
  wrap.addEventListener("mouseleave", function () { mouse.inside = false; });
  document.addEventListener("mousemove", function (e) {
    var r = canvas.getBoundingClientRect();
    mouse.doc = true;
    if (!mouse.inside) { mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; }
  });
  function overBot(x, y) { var g = ground() + bot.y; return Math.abs(x - bot.x) < 9 * P && y > g - 27 * P && y < g + 2; }
  wrap.addEventListener("click", function (e) {
    var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (overBot(x, y)) {
      jump(compact ? 110 : 200);
      if (Math.random() < 0.3) bot.spinV = (Math.random() < 0.5 ? -1 : 1) * TAU * 1.5;
      say(pick(QUIPS), 2000);
      burst("spark", bot.x, ground() - 22 * P, 6, { colors: ["#9999ff", "#ffd34d", "#5ad1ff"], min: 30, max: 90, ttlMin: 0.3, ttlMax: 0.6 });
    } else if (!compact && y < ground()) {
      bot.tx = clamp(x, 20, W - 20); // walk where you click
      if (mood === "idle") { gag = "wander"; gagT = 0; }
    }
    kick();
  });

  document.addEventListener("visibilitychange", kick);
  if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe(wrap);
  window.addEventListener("resize", resize);

  bot.x = 70;
  resize();
  gagAt = Date.now() + 2500;
  kick();

  X.mascot = { say: say, jump: jump, addKey: addKey };
})();
