---
name: aecrack
description: Drive AECrack (the user's own After Effects panel) from Claude - 60 text presets and 16 text transitions, glitch/FX transitions, batch "sets" animation, quick ease, anchor, nulls, stagger, expression behaviors, text boxes, grainy blur, Re-Key and project cleanup. Use when the user mentions AECrack, wants one of its text presets or transitions, or for fast layer tools.
requires: ~/apps/aecrack/jsx/host.jsx, ~/Library/Application Support/Adobe/CEP/extensions/com.martin.aecrack/jsx/host.jsx
---

# AECrack

AECrack's After Effects side is plain ExtendScript with global functions. Each takes a JSON STRING, works in
one undo group on the ACTIVE comp and the SELECTED layers, and returns a JSON string `{"ok":true,...}` or
`{"ok":false,"error":"..."}`. Call them with `run_extendscript`.

## Load (once per After Effects session; loading again is harmless)
```js
var d = Folder("~/Library/Application Support/Adobe/CEP/extensions/com.martin.aecrack/jsx");
if (!d.exists) d = Folder("~/apps/aecrack/jsx");
var files = ["host.jsx", "motion.jsx", "project.jsx", "fx.jsx", "sets.jsx"];
for (var i = 0; i < files.length; i++) $.evalFile(new File(d.fsName + "/" + files[i]));
return tc_status();
```
Then select the layers first (`set_layer` can't select; use run_extendscript: `layer.selected = true` after deselecting the others)
and make the comp active (`set_composition {open_in_viewer: true}`).

## Layer tools: tc_tool(json)
| op | payload | does |
|---|---|---|
| ease | `{op:"ease", side:"both"|"in"|"out", inf:70, outf:70}` | Motion-style quick ease on the SELECTED keyframes (0 = linear side) |
| anchor | `{op:"anchor", x:0.5, y:0.5}` | anchor to a point of the layer bounds (0..1), without moving the layer |
| null | `{op:"null", mode:"one"|"each"}` | parent the selected layers to a new null (or one null each) |
| stagger | `{op:"stagger", frames:2, order:"sel"|"rev"|"stack"|"random"|"center", ease:"linear"|"in"|"out"|"inout", target:"layers"|"keys"}` | offset layers (or only their keys) by `frames` each |
| separate | `{op:"separate"}` | separate position dimensions |
| reverse / clone | `{op:"reverse"}` | reverse / duplicate the selected keyframes |
| shape | `{op:"shape", kind:"rect"|"rounded"|"circle"|"ring"|"pill"|"triangle"|"star", color:"#RRGGBB"}` | new centered shape layer |

Example: `return tc_tool('{"op":"ease","side":"both","inf":80,"outf":80}');`

## Text presets and transitions (compiled payloads)
Presets are compiled by AECrack's panel JavaScript, so generate the payload with its dev helper (Bash), then apply it:
```bash
node ~/apps/aecrack/dev/plan.js <presetId> <in|out|inout|loop> /tmp/tc.json "Your text"
node ~/apps/aecrack/dev/plan.js <transitionId> tr /tmp/tc.json "Text A" "Text B"
node ~/apps/aecrack/dev/plan.js <fxPresetId> fx[:cut|:in|:out|:inout] /tmp/fx.json       # glitch/FX transitions -> ac_transition
node ~/apps/aecrack/dev/plan.js <moveId> set[:in|:out|:inout] /tmp/set.json              # batch "sets" -> ac_set_apply
```
The helper prints which function to call. The payload creates a NEW text layer (`forceNew: true`, white Inter SemiBold 160 px);
to animate the selected text layer instead, edit the JSON: `"forceNew": false` and adjust `style`. Then:
```js
var f = new File("/tmp/tc.json"); f.encoding = "UTF-8"; f.open("r"); var s = f.read(); f.close();
return tc_apply(s);          // or tc_transition(s) / ac_transition(s) / ac_set_apply(s)
```
Preset ids: rise slot-rise slot-drop word-lift line-reveal letter-fade slide word-slide track-in pop grow type-pop blur-in
blur-rise focus zoom-blur push-in smoke neon-rise dissolve drop elastic-pop spring-up twist scatter swing ripple skew-slide
rubber flip-up card-flip tumble depth-fly spin-words fold decode matrix typewriter terminal count-up binary split-flap glitch
color-delay color-pop color-slot color-slide color-spin; loops: wave float weight-pulse hop flicker jitter breathe color-wave
sway spin-3d glow-breathe cycle-words.
Transitions: blur-swap slot-machine scramble-morph retype flip-board scatter-swap zoom-through track-swap glitch-cut word-push
elastic-swap depth-swap line-wipe matrix-swap color-delay-swap color-slot-swap.
`tc_remove()` strips everything AECrack added from the selected layers.

## Other tools
- `tc_behavior(json)`: expression behaviors with sliders on the selected layers (`tc_behavior_remove()` undoes them).
- `tc_textbox({pl,pr,pt,pb,sx,sy,skew,round,fill,fillOp,stroke,sw,live})`: a box that follows the selected text layer.
- `tc_grainblur({mode:"vignette"|"focus"|"tilt"|"frosted", blur, size, feather, aspect, grain, grainSize, animated, invert})`.
- Re-Key: `tc_rekey_capture()` then `tc_rekey_apply({set, rel, scale, reverse, stagger})` copies a keyframe set to other layers.
- Project: `tc_project_scan()` and `tc_project_clean({organize, everything, names, remove:[ids], dedupe, emptyFolders, dry})` (project-cleanup skill).

## Notes
- AECrack's user presets and palettes live in its panel's storage; scripts can't read them. Ask the user which preset they like.
- Check the result with capture_frame frames: 6.
