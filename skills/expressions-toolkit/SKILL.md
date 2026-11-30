---
name: expressions-toolkit
description: Reliable After Effects expressions for motion design - wiggle variants, loopOut/loopIn cycles, inertial bounce and overshoot, time offsets and delays, linking to controls (sliders, checkboxes, points), counters, auto-orient and follow. Use when the user wants procedural motion, loops, bounces, rigs with controls, or "make it automatic".
---

# Expressions toolkit

Apply with `set_expression {layer, property, expression}`; it evaluates and reports errors. Projects may use the
Legacy ExtendScript engine (ae_status says which): stick to the syntax below, which works in both.
Prefer controls (Expression Controls effects) over magic numbers so the user can tweak:
`apply_effect {effect: "Slider Control", name: "Bounce Amp"}`, then `effect("Bounce Amp")("Slider")`.

## Wiggle
- Basic: `wiggle(2, 30)` (2 times/s, 30 px).
- One axis (position): `[value[0], wiggle(2, 30)[1]]`.
- Smooth, looping wiggle (seconds `loopTime`):
  ```js
  freq = 1; amp = 40; loopTime = 3; t = time % loopTime;
  w1 = wiggle(freq, amp, 1, 0.5, t); w2 = wiggle(freq, amp, 1, 0.5, t - loopTime);
  linear(t, 0, loopTime, w1, w2)
  ```
- Fade a wiggle in/out with a slider "Wiggle Amount" (0-100): `value + (wiggle(3, 25) - value) * effect("Wiggle Amount")("Slider") / 100`.

## Loops
- `loopOut("cycle")`, `loopOut("pingpong")`, `loopOut("offset")` (continues the motion, great for walking/scrolling), `loopIn("cycle")`.
- Only loops existing keyframes: set 2+ keys first.

## Inertial bounce (overshoot after the last key)
```js
amp = 0.06; freq = 2.5; decay = 6;
n = 0; if (numKeys > 0) { n = nearestKey(time).index; if (key(n).time > time) n--; }
if (n > 0) { t = time - key(n).time; v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);
  value + v * amp * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t); } else value
```
Works on position, scale, rotation. Tune amp (strength), freq (wobbles/s), decay (how fast it settles).

## Delays and cascades
- Follow another layer with a delay (frames): `d = 3 * thisComp.frameDuration; thisComp.layer("Leader").transform.position.valueAtTime(time - d)`.
- Cascade by layer index: `d = (index - 1) * 2 * thisComp.frameDuration; valueAtTime(time - d)` on each copy (copy the expression with batch).
- Prefer `arrange_layers {operation: "stagger"}` / `copy_animation {stagger}` when the motion is keyframed: keys stay editable.

## Controls and rigs
- Link to a null's slider: `thisComp.layer("CTRL").effect("Size")("Slider")`.
- Checkbox toggle: `effect("On")("Checkbox") == 1 ? 100 : 0`.
- Color control: `thisComp.layer("CTRL").effect("Brand Color")("Color")`.
- Point control for a target: `lookAt(position, thisComp.layer("CTRL").effect("Target")("Point"))` (3D).

## Counters and text
- Counter on Source Text: `Math.round(linear(time, 0, 2, 0, 1250)).toLocaleString()` - in Legacy engine use a manual thousands separator:
  `n = Math.round(linear(time, 0, 2, 0, 1250)); s = "" + n; s.replace(/\B(?=(\d{3})+(?!\d))/g, " ")`.
- Typewriter: text_animator preset `typewriter`-like behaviour is better done with `text_animator` than an expression.

## Utility
- Hold the value but snap to frames (stepped, 12 fps feel): `posterizeTime(12); value` (first line).
- Keep stroke width constant while scaling: `value / (length(toComp([0,0]), toComp([0.7071,0.7071])) || 0.001)`.
- Auto-orient along a path: Layer > Transform > Auto-Orient; for 2D rotation from motion: `v = velocity; radiansToDegrees(Math.atan2(v[1], v[0]))`.

## Checks
- `set_expression` returns errors: fix and retry; disable rather than delete when testing (`enabled: false`).
- capture_frame frames: 6 to see that the loop/bounce reads at speed.
