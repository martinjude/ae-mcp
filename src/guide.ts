/** Sent to every client at initialization (MCP `instructions`). Keep it short and procedural. */
export const INSTRUCTIONS = `This server controls Adobe After Effects.

How to work well:
1. Call ae_status first. If it is not connected, call it once more a few seconds later (the bridge resumes by itself after After Effects saves or closes a dialog); if it still is not connected, tell the user its "fix" text. Follow the projectBrief it returns (style, rhythm: with a tempo, place keyframes on beats = 60/BPM s; brand) and the projectNotes.
2. Look before you edit: get_composition lists layers (index 1 = top); get_layer shows transform, effects and keyframes; get_properties gives exact property paths; get_selection shows what the user selected.
3. References: "comp" = composition name (omit it to use the active composition). "layer" = layer name or 1-based index.
4. Units: time in seconds; position in pixels from the comp's top-left (comp center = [width/2, height/2]); scale and opacity in percent; rotation in degrees; colors as "#RRGGBB".
5. Prefer the high-level tools: add_text_layer / add_shape_layer / add_solid_layer, set_layer for transform and switches, quick_animate for fades, slides, pops and spins, text_animator for per-character text animation, set_keyframes for custom motion and edit_keyframes to refine easing/timing, edit_shape for repeaters and other shape operators, layer_styles for shadows/strokes/glows, arrange_layers to align, distribute and stagger, apply_effect for effects. Use set_property for anything else.
6. Several steps at once: batch runs many tool calls in one round trip and one undo step.
7. After visual changes, call capture_frame to see the result (frames: 6 gives a contact sheet of the motion) and fix what looks wrong.
8. Each modifying call is one undo step; "undo" reverts it. Record lasting project conventions with project_notes add_note; when the user describes the style, rhythm, tempo or brand, save it with project_notes set_brief.
9. Errors explain what went wrong and list valid options (layer names, property paths, effect names). Read the hint and retry with corrected arguments.
10. run_extendscript is a last resort when no tool fits.
More examples: read the resource ae-mcp://guide.`;

/** Longer cookbook, exposed as a resource. */
export const GUIDE = `# After Effects MCP - cookbook

## Typical title animation
1. create_composition {name: "Intro", width: 1920, height: 1080, duration: 5}
2. add_solid_layer {name: "BG", color: "#101820"}
3. add_text_layer {text: "Hello", font_size: 140, color: "#FFFFFF"}
4. quick_animate {layer: "Hello", animation: "pop_in", duration: 0.6}
5. quick_animate {layer: "Hello", animation: "fade_out", duration: 0.5}
6. capture_frame {time: 1}

## Build in one step
batch {operations: [
  {tool: "create_composition", args: {name: "Card", duration: 4}},
  {tool: "add_solid_layer", args: {name: "BG", color: "#0E1116"}},
  {tool: "add_text_layer", args: {text: "Launch day", font_size: 120}},
  {tool: "text_animator", args: {layer: "Launch day", preset: "cascade_in", duration: 0.9}}]}
One undo reverts the whole batch. Invalid operations are reported before anything runs.

## Text animation
text_animator {layer: "Title", preset: "cascade_in"}  (also blur_in, word_by_word, random_fade, tracking_expand, scale_up; reverse: true animates out)
Custom: text_animator {layer: "Title", properties: {opacity: 0, position: [0, 60], blur: 12}, based_on: "words", shape: "ramp_up",
  animate: {property: "offset", from: -100, to: 100}, duration: 1.2}

## Custom motion
set_keyframes {layer: "Logo", property: "Position", keyframes: [
  {time: 0, value: [-200, 540]}, {time: 1, value: [960, 540], easing: "ease"}]}
Values per property: Position [x, y] (or [x, y, z] for 3D), Scale [x, y] in % (or one number),
Rotation degrees, Opacity 0-100, colors "#RRGGBB".

## Refining easing and timing
edit_keyframes {layer: "Logo", property: "Position", bezier: "ease_out_expo"}   (or [0.16, 1, 0.3, 1], like CSS cubic-bezier)
edit_keyframes {layer: "Logo", property: "Position", duration: 0.6}   retime the keys to span 0.6 s
edit_keyframes {layer: "Logo", property: "Scale", shift: -0.2}   or reverse: true, interpolation: "hold"
Without "property", edit_keyframes works on the keyframes the user selected in After Effects (see get_selection).

## Layout and stagger
arrange_layers {layers: ["A", "B", "C"], operation: "distribute"}; {operation: "align", align: ["left", "bottom"], to: "comp", margin: 80}
arrange_layers {layers: ["Word 1", "Word 2", "Word 3"], operation: "stagger", step: 0.08}

## Effects
apply_effect {layer: "Hello", effect: "Glow", properties: {"Glow Radius": 40}}
If a parameter name is not recognized (e.g. in a non-English AE), the result lists every parameter
with its matchName; use that in set_property, e.g. property "Effects/Glow/ADBE Glo2-0003".

## Shapes
add_shape_layer {shape: "rectangle", size: [600, 120], roundness: 24, fill_color: "#FFCC00"}
Operators: edit_shape {layer: "Dot", add: [{type: "repeater", copies: 8, position: [90, 0], end_opacity: 0}]}
(also offset_paths, round_corners, wiggle_paths, zig_zag, twist, pucker_bloat, merge_paths, trim_paths, gradient_fill...)

## Layer styles
layer_styles {layer: "Title", styles: [{type: "drop_shadow", opacity: 40, distance: 10, size: 24}, {type: "stroke", color: "white", size: 3}]}
Change its color later: set_property {layer: "Rectangle", property: "Fill Color", value: "#00AAFF"}
Draw-on lines: add_shape_layer {shape: "path", path_points: [[-300,0],[300,0]], closed: false, fill_color: "none", stroke_color: "white", stroke_width: 8, trim_paths: true},
then set_keyframes {property: "Trim End", keyframes: [{time: 0, value: 0}, {time: 1, value: 100}]}.

## Parenting and nulls
add_null_layer {name: "Control"} then set_layer {layer: "Hello", parent: "Control"}.
Animating the null moves its children.

## 3D
set_layer {layer: "Card", three_d: true}; add_camera_layer {}; set_keyframes on the camera "Position" ([x, y, z]).

## Expressions
set_expression {layer: "Gear", property: "Rotation", expression: "time * 90"}
The result includes "expressionError" if it fails; fix and call again. The JavaScript expression engine
supports modern syntax; helpers: wiggle(f, a), loopOut("cycle"), linear(t, t1, t2, v1, v2), ease(...).

## Checking your work
capture_frame {frames: 6} returns one contact sheet across the work area; capture_frame {times: [0.2, 0.6, 1.0]} for exact moments.
Compare with the intent, then fix and look again.

## Project memory and brief
Saved projects get a .claude folder next to the .aep: CLAUDE.md (the user's brief, a snapshot, conventions, notes), settings and this cookbook as a skill.
project_notes {operation: "set_brief", brief: {rhythm: "Snappy, cuts on the beat", bpm: 120}} saves what the user says about style/rhythm/brand.
project_notes {operation: "add_note", text: "Brand orange #FF5A1F; titles Inter Bold"} records a convention for later sessions.
With a tempo, 1 beat = 60/BPM s (120 BPM: 0.5 s); composition markers in the snapshot often mark beats or sections.

## Paths
Property paths use "/" between levels. Each level may be the display name, the internal match name,
an English alias (Transform, Position, Scale, Rotation, Opacity, Anchor Point, Effects, Masks, Text,
Source Text, Contents, Fill Color, Stroke Color, Stroke Width, Trim Start, Trim End...) or "#index".
`;
