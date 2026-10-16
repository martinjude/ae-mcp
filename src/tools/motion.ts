import { z } from "zod";
import { bool, comp, easing, int, layer, layers, num, parseJsonish, time, vec } from "../schemas.js";
import type { ToolDef } from "./registry.js";

const looseObject = (desc: string) => z.preprocess(parseJsonish, z.record(z.any())).describe(desc);
const objectList = (desc: string) => z.preprocess(parseJsonish, z.union([z.array(z.union([z.string(), z.record(z.any())])), z.string(), z.record(z.any())])).describe(desc);

export const motionTools: ToolDef[] = [
  {
    name: "text_animator",
    title: "Animate text per character / word / line",
    category: "animate",
    description:
      "Add a text animator with a range selector to a text layer: per-character, per-word or per-line reveals and effects. " +
      "Quickest: a `preset` (cascade_in, blur_in, word_by_word, random_fade, tracking_expand, scale_up), optionally with duration/start_time/reverse. " +
      "Custom: `properties` are the values characters take while selected (e.g. {opacity: 0, position: [0, 40]}), the selector picks which characters, " +
      "and `animate` keyframes the selector (offset -100 -> 100 with shape ramp_up is the classic cascade). reverse: true animates out instead of in.",
    input: {
      comp,
      layer,
      preset: z.enum(["cascade_in", "blur_in", "word_by_word", "random_fade", "tracking_expand", "scale_up"]).optional().describe("Ready-made text animation."),
      properties: looseObject(
        "Animator properties and their values: position [x, y], scale (% or [x, y]), rotation, skew, opacity, fill_color, stroke_color, stroke_width, tracking, blur ([x, y] or px), line_spacing, character_offset.",
      ).optional(),
      based_on: z.enum(["characters", "characters_excluding_spaces", "words", "lines"]).optional().describe("Unit the selector works on (default characters)."),
      shape: z.enum(["square", "ramp_up", "ramp_down", "triangle", "round", "smooth"]).optional().describe("Selector shape (ramp_up gives smooth cascades)."),
      start: num("Selector start in % (0-100).").optional(),
      end: num("Selector end in % (0-100).").optional(),
      offset: num("Selector offset in % (-100..100).").optional(),
      amount: num("How strongly the animator applies, % (default 100).").optional(),
      ease_high: num("Selector Ease High % (-100..100).").optional(),
      ease_low: num("Selector Ease Low % (-100..100).").optional(),
      smoothness: num("Smoothness % for the square shape.").optional(),
      randomize: bool("Randomize the order of characters.").optional(),
      seed: int("Random seed for randomize.").optional(),
      mode: z.enum(["add", "subtract", "intersect", "min", "max", "difference"]).optional().describe("Selector mode."),
      animate: looseObject("Keyframe the selector or an animator property: {property: 'offset'|'start'|'end'|<animator property>, from, to}.").optional(),
      start_time: time("When the animation starts (default: layer in point; with reverse, it ends at the out point).").optional(),
      duration: time("Animation length in seconds (preset default, else 1).").optional(),
      easing: easing.optional(),
      ease_influence: num("Ease strength 0.1-100.").optional(),
      reverse: bool("Animate out instead of in (swaps from/to).").optional(),
      name: z.string().optional().describe("Animator name."),
    },
  },
  {
    name: "edit_keyframes",
    title: "Edit existing keyframes (easing, timing)",
    category: "animate",
    description:
      "Change keyframes that already exist: easing (named, a CSS cubic-bezier like [0.16, 1, 0.3, 1] or 'ease_out_expo', or explicit ease_in/ease_out speed+influence), " +
      "interpolation (linear, bezier, hold, auto_bezier, continuous), roving, and timing: shift by seconds, scale/duration to retime, reverse, or snap_to_frames " +
      "(moves keys that sit between frames onto the nearest frame; retimed keys always land on frames). " +
      "Targets: `property` on `layer` (all keys, or pick with `times` / `indices` / selected_keys), or omit property to edit the keyframes selected in After Effects.",
    input: {
      comp,
      layer: layer.optional(),
      property: z.string().optional().describe("Property path or name, e.g. 'Position'. Omit to use the keyframes selected in After Effects."),
      times: z.preprocess(parseJsonish, z.array(time())).optional().describe("Only the keys at these times."),
      indices: z.preprocess(parseJsonish, z.array(z.number())).optional().describe("Only these keys (1-based)."),
      selected_keys: bool("Only the keys selected in After Effects on that property.").optional(),
      easing: easing.optional(),
      ease_influence: num("Influence 0.1-100 for `easing` (default 33).").optional(),
      bezier: z
        .union([vec("[x1, y1, x2, y2] like CSS cubic-bezier, applied to each segment between chosen keys."), z.string()])
        .optional()
        .describe("CSS cubic-bezier [x1, y1, x2, y2] or a name: ease_in/out/in_out + _sine, _cubic, _quint, _expo, _back (e.g. 'ease_out_expo')."),
      ease_in: looseObject("{speed, influence} for the incoming side of each chosen key.").optional(),
      ease_out: looseObject("{speed, influence} for the outgoing side of each chosen key.").optional(),
      interpolation: z.enum(["linear", "bezier", "hold", "auto_bezier", "continuous"]).optional(),
      roving: bool("Roving keys (spatial properties; not the first/last key).").optional(),
      shift: time("Move the chosen keys by this many seconds (negative = earlier).").optional(),
      scale: num("Retime: multiply the time between keys by this factor (0.5 = twice as fast).").optional(),
      duration: time("Retime so the chosen keys span exactly this long.").optional(),
      anchor_time: time("Time that stays fixed when retiming (default: first chosen key).").optional(),
      reverse: bool("Play the chosen keys backwards.").optional(),
      snap_to_frames: bool("Move keys that sit between frames onto the nearest whole frame (get_layer flags them as offFrame).").optional(),
    },
  },
  {
    name: "copy_animation",
    title: "Copy an animation from a reference layer",
    category: "animate",
    description:
      "Copy the keyframes (values, timing and easing) of one layer onto other layers, adapted to each target: by default transform values are relative to the " +
      "target's current pose (position/rotation as offsets, scale/opacity proportionally; effects and other properties copy as-is), so a hand-made 'Click' " +
      "or 'Enter from left' works on any layer. " +
      "Use it to reuse motion references the user animated by hand (ae_status lists them under motionReferences; when from_comp is omitted, " +
      "reference comps are searched first) or to repeat a motion across layers (stagger). Effects animated on the source are added to targets that lack them.",
    input: {
      comp: z.union([z.string(), z.number()]).optional().describe("Composition of the target layers (default: the active one)."),
      layers: layers.optional().describe("Target layers (default: the selected layers)."),
      from_layer: z.union([z.string(), z.number()]).describe("Layer whose animation is copied, e.g. 'Click'."),
      from_comp: z.union([z.string(), z.number()]).optional().describe("Composition of the source layer (default: a motion-reference comp that has it, else the target comp)."),
      properties: z.preprocess(parseJsonish, z.array(z.string())).optional().describe("Only these source properties (paths/names), e.g. ['Scale']. Default: every animated property."),
      values: z.enum(["relative", "absolute"]).optional().describe("relative (default): adapt transform values to each target's current pose; absolute: copy the exact values."),
      rest: z.enum(["end", "start"]).optional().describe("Which source keyframe is the 'rest pose' matched to the target's current values: end (default; entrances, clicks) or start (exits)."),
      start_time: time("When the copied animation starts on the target (default: the target's in point; with rest: start, it ends at the out point).").optional(),
      end_time: time("Alternatively, when it should end.").optional(),
      duration: time("Retime the whole animation to this length.").optional(),
      speed: num("Or play it this many times faster (2 = twice as fast).").optional(),
      stagger: time("Delay added for each successive target layer.").optional(),
      clear_existing: bool("Remove all existing keyframes on the copied properties first (default: only keys inside the pasted range are replaced).").optional(),
      include_expressions: bool("Also copy expressions (default true).").optional(),
      add_missing_effects: bool("Add effects the source animates but the target lacks (default true).").optional(),
    },
  },
  {
    name: "edit_shape",
    title: "Add shape operators or shapes to a shape layer",
    category: "edit",
    description:
      "Add operators to a shape layer (or one of its groups): repeater, offset_paths, round_corners, wiggle_paths, zig_zag, twist, pucker_bloat, " +
      "merge_paths, trim_paths, wiggle_transform, fill, stroke, gradient_fill, gradient_stroke - each with its options, e.g. " +
      "{type: 'repeater', copies: 6, position: [120, 0], end_opacity: 0}. Also add another shape (add_group, same options as add_shape_layer) or remove an item.",
    input: {
      comp,
      layer,
      group: z.string().optional().describe("Shape group to work in (name or path). Default: the layer's Contents."),
      add: objectList(
        "Operators: [{type, ...options}] or a type name. Options: repeater {copies, offset, position, scale, rotation, start_opacity, end_opacity, composite}, " +
          "offset_paths {amount, line_join, copies}, round_corners {radius}, wiggle_paths {size, detail, points, wiggles_per_second, correlation, seed}, " +
          "zig_zag {size, ridges, points}, twist {angle, center}, pucker_bloat {amount}, merge_paths {mode: merge|add|subtract|intersect|exclude}, " +
          "trim_paths {start, end, offset, trim_multiple}, wiggle_transform {wiggles_per_second, position, scale, rotation}, fill {color, opacity}, " +
          "stroke {color, width, opacity, line_cap, line_join}, gradient_fill/gradient_stroke {gradient_type, start_point, end_point, opacity, width}.",
      ).optional(),
      add_group: looseObject("Add a shape group: {shape: 'ellipse', size: [200, 200], fill_color: '#FF5500', name: 'Dot'} (same options as add_shape_layer).").optional(),
      remove: z.union([z.string(), z.number()]).optional().describe("Name or index of an item in the group to delete."),
    },
  },
  {
    name: "layer_styles",
    title: "Add or edit layer styles",
    category: "effects",
    description:
      "Photoshop-style layer styles: drop_shadow, inner_shadow, outer_glow, inner_glow, bevel_emboss, satin, color_overlay, gradient_overlay, stroke. " +
      "Options: color, opacity, size, distance, angle, spread, noise, depth, softness, position (stroke: outside|inside|center); enabled: false turns one off. " +
      "Example: styles [{type: 'drop_shadow', opacity: 40, distance: 12, size: 24}, {type: 'stroke', color: 'white', size: 4}]. Returns every parameter.",
    input: {
      comp,
      layer,
      styles: objectList("Styles to add or edit: [{type, ...options}] or a type name. Raw parameters: {type, properties: {'noise': 5}}."),
    },
  },
  {
    name: "arrange_layers",
    title: "Align, distribute, fit or stagger layers",
    category: "edit",
    description:
      "Layout and timing for several layers at once. align (left, right, top, bottom, h_center, v_center, center; to the comp or the selection bounds), " +
      "center (in the comp), distribute (even gaps, horizontal or vertical, or a fixed `spacing`), fit (scale to the comp: contain, cover, width, height, stretch), " +
      "stagger (start each layer `step` seconds after the previous) and sequence (back-to-back, optional overlap). Keyframed positions move as a whole.",
    input: {
      comp,
      layers: layers.optional().describe("Layers (names or indices). Default: the selected layers."),
      operation: z.enum(["align", "center", "distribute", "fit", "stagger", "sequence"]),
      align: z.preprocess(parseJsonish, z.union([z.string(), z.array(z.string())])).optional().describe("For align: e.g. 'left', 'center', or ['right', 'bottom']."),
      to: z.enum(["comp", "selection"]).optional().describe("Align relative to the comp (default for one layer) or the layers' combined bounds (default for several)."),
      margin: num("Inset from the comp edges in pixels (align to comp, fit).").optional(),
      axis: z.enum(["horizontal", "vertical"]).optional().describe("For distribute (default horizontal)."),
      spacing: num("For distribute: fixed gap in pixels instead of even spacing.").optional(),
      fit: z.enum(["contain", "cover", "width", "height", "stretch"]).optional().describe("For fit (default contain)."),
      step: time("For stagger: delay between layers in seconds (default 0.1).").optional(),
      overlap: time("For sequence: overlap between consecutive layers in seconds.").optional(),
      order: z.enum(["given", "stack", "reverse", "random"]).optional().describe("For stagger/sequence: order of the layers (default: as given)."),
      start_time: time("For stagger/sequence: when the first layer starts (default: earliest in point).").optional(),
      time: time("Time at which bounds are measured (default: current time).").optional(),
    },
  },
];
