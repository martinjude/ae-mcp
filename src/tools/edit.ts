import { z } from "zod";
import { anyValue, blendMode, bool, comp, easing, int, layer, layers, num, point, scale, time, vec } from "../schemas.js";
import { textStyle } from "./create.js";
import type { ToolDef } from "./registry.js";

export const editTools: ToolDef[] = [
  {
    name: "set_layer",
    title: "Change layer settings and transform",
    category: "edit",
    description:
      "Change a layer's attributes and static transform values in one call: name, visibility, solo, lock, timing (in/out points), parent, blend mode, 3D, " +
      "track matte, and position / scale / rotation / opacity / anchor point. Only pass what you want to change. " +
      "If a transform property is already keyframed, pass `time` to set a keyframe instead.",
    input: {
      comp,
      layer,
      name: z.string().optional().describe("Rename the layer."),
      enabled: bool("Visible (eye switch).").optional(),
      solo: bool("Solo switch.").optional(),
      shy: bool("Shy switch.").optional(),
      locked: bool("Lock switch.").optional(),
      position: point().optional(),
      scale: scale().optional(),
      rotation: num("Rotation in degrees.").optional(),
      opacity: num("Opacity 0-100.").optional(),
      anchor_point: point("Anchor point in the layer's own pixel space.").optional(),
      time: time("If set, transform values are written as keyframes at this time.").optional(),
      in_point: time("When the layer becomes visible (seconds).").optional(),
      out_point: time("When the layer stops being visible (seconds).").optional(),
      start_time: time("Shift the whole layer so its source starts at this time.").optional(),
      stretch: num("Time stretch in percent (100 = normal, 200 = half speed).").optional(),
      parent: z.union([z.string(), z.number()]).optional().describe("Parent layer name/index, or 'none' to unparent."),
      blend_mode: blendMode.optional(),
      three_d: bool("3D layer switch.").optional(),
      motion_blur: bool("Layer motion blur switch.").optional(),
      adjustment: bool("Adjustment layer switch.").optional(),
      guide: bool("Guide layer (not rendered).").optional(),
      collapse_transformation: bool("Collapse transformations / continuously rasterize.").optional(),
      label: z.union([z.string(), z.number()]).optional().describe("Label color 0-16 or a name (red, yellow, blue...)."),
      track_matte: z
        .union([
          z.string(),
          z.object({
            layer: z.union([z.string(), z.number()]).optional().describe("The matte layer."),
            type: z.enum(["alpha", "alpha_inverted", "luma", "luma_inverted", "none"]),
          }),
        ])
        .optional()
        .describe("Track matte, e.g. {layer: 'Mask Shape', type: 'alpha'}, or 'none' to remove."),
    },
  },
  {
    name: "layer_operation",
    title: "Duplicate, delete, reorder or select layers",
    category: "edit",
    destructive: true,
    description:
      "Structural layer operations: duplicate, delete, move_to_top, move_to_bottom, move_up, move_down, move_before (target), move_after (target), " +
      "move_to_index (index), select, deselect, and trim_to_visible: cut each layer's in/out points to the frames where it is actually visible " +
      "(opacity > 0, scale not 0, inside the frame), so layers don't span the whole comp when the element only appears for part of it. " +
      "Works on one or several layers (default: the selected ones). Index 1 is the top of the stack (drawn in front).",
    input: {
      comp,
      layers: layers.optional().describe('One layer or an array of layers (names or 1-based indices). Default: the selected layers.'),
      operation: z.enum(["duplicate", "delete", "move_to_top", "move_to_bottom", "move_up", "move_down", "move_before", "move_after", "move_to_index", "trim_to_visible", "select", "deselect"]),
      target: z.union([z.string(), z.number()]).optional().describe("Reference layer for move_before / move_after."),
      index: int("Destination index for move_to_index.").optional(),
      new_name: z.string().optional().describe("Name for duplicates."),
      exclusive: bool("For select: deselect all other layers first (default true).").optional(),
      pad: time("For trim_to_visible: extra time to keep before and after the visible part (default 0).").optional(),
    },
  },
  {
    name: "precompose_layers",
    title: "Precompose layers",
    category: "edit",
    description: "Move one or more layers into a new composition (precomp) that replaces them in the current composition.",
    input: {
      comp,
      layers,
      name: z.string().optional().describe("Name of the new precomp."),
      move_all_attributes: bool("Move effects/masks/keyframes into the precomp (default true). false only works with one layer.").optional(),
      open: bool("Open the new precomp in the viewer.").optional(),
    },
  },
  {
    name: "set_property",
    title: "Set any property value",
    category: "edit",
    description:
      "Set the value of any layer property by path: transform ('Position', 'Opacity'), effect parameters ('Effects/Gaussian Blur/Blurriness'), shape properties " +
      "('Fill Color'), text ('Source Text'), camera/light options, etc. Paths from get_properties always work; English names work in any AE language. " +
      "Values: numbers, [x, y] arrays, colors ('#FF0000'), strings for text or dropdown options. Pass `time` to set a keyframe instead of a static value.",
    input: {
      comp,
      layer,
      property: z.string().describe("Property path or name, e.g. 'Scale', 'Transform/Rotation', 'Effects/Glow/Glow Radius', or a path from get_properties."),
      value: anyValue("New value: number, array, color, string, or boolean (checkboxes)."),
      time: time("Set as a keyframe at this time instead of a static value.").optional(),
    },
  },
  {
    name: "update_text",
    title: "Edit a text layer",
    category: "edit",
    description: "Change the text content and/or style of an existing text layer (font, size, color, outline, alignment, spacing).",
    input: {
      comp,
      layer,
      text: z.string().optional().describe("New text. Use \\n for line breaks."),
      ...textStyle,
      recenter_anchor: bool("Re-center the anchor on the new text (default: only if it was centered before).").optional(),
    },
  },
  {
    name: "add_mask",
    title: "Add a mask",
    category: "edit",
    description:
      "Add a mask to a layer: rectangle, ellipse or custom path, in the layer's own pixel coordinates (for footage and solids [0, 0] is the top-left of the layer). " +
      "Default rect covers the whole layer.",
    input: {
      comp,
      layer,
      shape: z.enum(["rectangle", "ellipse", "path"]).optional().describe("Mask shape (default rectangle)."),
      rect: vec("[x, y, width, height] for rectangle/ellipse.").optional(),
      path_points: z.array(z.array(z.number()).min(2).max(2)).optional().describe("Vertices for shape 'path': [[x, y], ...]."),
      closed: bool("Close the path (default true).").optional(),
      mode: z.enum(["add", "subtract", "intersect", "lighten", "darken", "difference", "none"]).optional().describe("Mask mode (default add)."),
      inverted: bool("Invert the mask.").optional(),
      feather: num("Feather in pixels.").optional(),
      opacity: num("Mask opacity 0-100.").optional(),
      expansion: num("Mask expansion in pixels (negative shrinks).").optional(),
      name: z.string().optional().describe("Mask name."),
    },
  },
  {
    name: "add_marker",
    title: "Add a marker",
    category: "edit",
    description: "Add a marker with a comment to a layer (if `layer` is given) or to the composition timeline.",
    input: {
      comp,
      layer: layer.optional().describe("Layer for a layer marker; omit for a composition marker."),
      time: time("Marker time (default: current time).").optional(),
      comment: z.string().optional().describe("Marker text."),
      duration: time("Marker duration in seconds.").optional(),
      chapter: z.string().optional().describe("Chapter name."),
      url: z.string().optional().describe("Web link."),
      label: z.union([z.string(), z.number()]).optional().describe("Label color 0-16 or a name."),
    },
  },
  {
    name: "apply_effect",
    title: "Apply an effect",
    category: "effects",
    description:
      "Add an effect to a layer and optionally set its parameters. Accepts English names ('Gaussian Blur', 'Glow', 'Drop Shadow', 'Fill', 'Tint', 'Curves', " +
      "'Fractal Noise', 'Slider Control'...), localized names, or match names. Returns all parameters with names and values; adjust them later with set_property.",
    input: {
      comp,
      layer,
      effect: z.string().describe("Effect name or match name, e.g. 'Gaussian Blur' or 'ADBE Gaussian Blur 2'. Use list_effects to search."),
      properties: z
        .preprocess((v) => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return v; } })() : v), z.record(z.any()))
        .optional()
        .describe("Parameter values by name or match name, e.g. {\"Blurriness\": 20, \"Repeat Edge Pixels\": true}."),
      name: z.string().optional().describe("Rename this effect instance."),
    },
  },
  {
    name: "manage_effect",
    title: "Manage an applied effect",
    category: "effects",
    destructive: true,
    description: "Inspect, remove, enable, disable, rename, duplicate or reorder an effect already on a layer.",
    input: {
      comp,
      layer,
      effect: z.union([z.string(), z.number()]).describe("Effect name on the layer, match name, or 1-based index in the effect stack."),
      operation: z.enum(["inspect", "remove", "enable", "disable", "rename", "duplicate", "move_to_index"]),
      new_name: z.string().optional().describe("For rename."),
      index: int("For move_to_index (1 = top of the effect stack).").optional(),
    },
  },
];

export const animateTools: ToolDef[] = [
  {
    name: "set_keyframes",
    title: "Animate a property with keyframes",
    category: "animate",
    description:
      "Add keyframes to any property. Each keyframe is {time, value, easing?}. Default easing is 'ease' (smooth, natural). " +
      "Example: property 'Position', keyframes [{time: 0, value: [200, 540]}, {time: 1.5, value: [1720, 540]}]. " +
      "For simple fades, slides and pops prefer quick_animate.",
    input: {
      comp,
      layer,
      property: z.string().describe("Property path or name, e.g. 'Position', 'Opacity', 'Scale', 'Rotation', 'Effects/Gaussian Blur/Blurriness'."),
      keyframes: z
        .preprocess(
          (v) => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return v; } })() : v),
          z.array(
            z.object({
              time: time("Keyframe time in seconds."),
              value: anyValue("Value at that time (number, [x, y], color...)."),
              easing: easing.optional(),
              ease_influence: num("Ease strength 0.1-100 (default 33).").optional(),
            }),
          ).min(1),
        )
        .describe("Keyframes to add (existing keyframes at the same times are replaced)."),
      easing: easing.optional().describe("Default easing for all keyframes (default 'ease')."),
      ease_influence: num("Default ease strength 0.1-100 (default 33; 60-80 feels snappier).").optional(),
      clear_existing: bool("Remove all existing keyframes on the property first.").optional(),
    },
  },
  {
    name: "remove_keyframes",
    title: "Remove keyframes",
    category: "animate",
    destructive: true,
    description: "Remove all keyframes from a property (it keeps its current value), or only those at the given times.",
    input: {
      comp,
      layer,
      property: z.string().describe("Property path or name."),
      times: z.array(time()).optional().describe("Only remove keyframes at these times. Omit to remove all."),
    },
  },
  {
    name: "set_expression",
    title: "Set an expression",
    category: "animate",
    description:
      "Set (or clear with an empty string) an After Effects expression on a property, then evaluate it and report any expression error. " +
      "Examples: 'wiggle(2, 30)', 'loopOut(\"cycle\")', 'time * 90'. Fix and retry if `expressionError` is returned.",
    input: {
      comp,
      layer,
      property: z.string().describe("Property path or name, e.g. 'Rotation' or 'Position'."),
      expression: z.string().describe("Expression code. Empty string removes it."),
      enabled: bool("Enable the expression (default true).").optional(),
    },
  },
  {
    name: "quick_animate",
    title: "Apply a ready-made animation",
    category: "animate",
    description:
      "One-call animations: fade_in, fade_out, scale_in, scale_out, pop_in (overshoot), slide_in / slide_out (direction left|right|top|bottom), " +
      "spin (turns), wiggle (expression; frequency, amount), pulse (expression; frequency, amount %), typewriter (text layers). " +
      "*_in animations default to starting at the layer's in point, *_out ones end at its out point. Animations end on the layer's current values. " +
      "When an entrance starts after the layer's in point (or an exit ends before its out point), the layer is trimmed to it, since it is invisible there.",
    input: {
      comp,
      layer,
      animation: z.enum(["fade_in", "fade_out", "scale_in", "scale_out", "pop_in", "slide_in", "slide_out", "spin", "wiggle", "pulse", "typewriter"]),
      start_time: time("When the animation starts.").optional(),
      duration: time("Animation length in seconds (default 0.5; spin 1; typewriter scales with text length).").optional(),
      direction: z.enum(["left", "right", "top", "bottom"]).optional().describe("slide_in: side it comes from (default left). slide_out: side it leaves to (default right)."),
      distance: num("Slide distance in pixels (default: comp width/height, i.e. off-screen).").optional(),
      turns: num("spin: number of full turns (default 1, negative = counter-clockwise).").optional(),
      frequency: num("wiggle/pulse: cycles per second.").optional(),
      amount: num("wiggle: pixels (default 30). pulse: percent (default 10).").optional(),
      property: z.string().optional().describe("wiggle: property to wiggle (default Position)."),
      easing: easing.optional().describe("Easing for keyframed animations (default 'ease')."),
      ease_influence: num("Ease strength 0.1-100.").optional(),
      trim_layer: bool("Trim the layer where the animation leaves it invisible (default true).").optional(),
    },
  },
];
