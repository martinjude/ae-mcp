/** Sent to every client at initialization (MCP `instructions`). Keep it short and procedural. */
export const INSTRUCTIONS = `This server controls Adobe After Effects.

How to work well:
1. Call ae_status first. If it is not connected, tell the user its "fix" text and stop.
2. Look before you edit: get_composition lists layers (index 1 = top); get_layer shows transform, effects and keyframes; get_properties gives exact property paths.
3. References: "comp" = composition name (omit it to use the active composition). "layer" = layer name or 1-based index.
4. Units: time in seconds; position in pixels from the comp's top-left (comp center = [width/2, height/2]); scale and opacity in percent; rotation in degrees; colors as "#RRGGBB".
5. Prefer the high-level tools: add_text_layer / add_shape_layer / add_solid_layer, set_layer for transform and switches, quick_animate for fades, slides, pops and spins, set_keyframes for custom motion, apply_effect for effects. Use set_property for anything else.
6. After visual changes, call capture_frame to see the result and fix what looks wrong.
7. Each modifying call is one undo step; "undo" reverts it.
8. Errors explain what went wrong and list valid options (layer names, property paths, effect names). Read the hint and retry with corrected arguments.
9. run_extendscript is a last resort when no tool fits.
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

## Custom motion
set_keyframes {layer: "Logo", property: "Position", keyframes: [
  {time: 0, value: [-200, 540]}, {time: 1, value: [960, 540], easing: "ease"}]}
Values per property: Position [x, y] (or [x, y, z] for 3D), Scale [x, y] in % (or one number),
Rotation degrees, Opacity 0-100, colors "#RRGGBB".

## Effects
apply_effect {layer: "Hello", effect: "Glow", properties: {"Glow Radius": 40}}
If a parameter name is not recognized (e.g. in a non-English AE), the result lists every parameter
with its matchName; use that in set_property, e.g. property "Effects/Glow/ADBE Glo2-0003".

## Shapes
add_shape_layer {shape: "rectangle", size: [600, 120], roundness: 24, fill_color: "#FFCC00"}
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
capture_frame at a few times (start, middle, end of an animation) and compare with the intent.

## Paths
Property paths use "/" between levels. Each level may be the display name, the internal match name,
an English alias (Transform, Position, Scale, Rotation, Opacity, Anchor Point, Effects, Masks, Text,
Source Text, Contents, Fill Color, Stroke Color, Stroke Width, Trim Start, Trim End...) or "#index".
`;
