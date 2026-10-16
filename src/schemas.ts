import { z } from "zod";

/*
 * Lenient building blocks. Smaller models often send numbers as strings ("100"), arrays as JSON
 * strings ("[960,540]") or booleans as "true"; we accept those instead of failing validation.
 * The engine also coerces, so these only need to get values past schema validation.
 */

export const parseJsonish = (v: unknown) => {
  if (typeof v === "string" && /^\s*[\[{]/.test(v)) {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
};
const numberish = (v: unknown) => (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : v);
const boolish = (v: unknown) => (v === "true" ? true : v === "false" ? false : v);

export const num = (desc: string) => z.preprocess(numberish, z.number()).describe(desc);
export const int = (desc: string) => z.preprocess(numberish, z.number().int()).describe(desc);
export const bool = (desc: string) => z.preprocess(boolish, z.boolean()).describe(desc);

const refValue = z.union([z.string(), z.number()]);

export const comp = z
  .union([z.string(), z.number()])
  .optional()
  .describe("Composition name (or numeric id). Omit to use the active composition.");

export const layer = refValue.describe('Layer name, or 1-based index (1 = top layer), or "id:<n>".');

export const layers = z
  .preprocess(parseJsonish, z.union([refValue, z.array(refValue).min(1)]))
  .describe('One layer or an array of layers (names or 1-based indices), e.g. ["Title", 3].');

export const time = (desc = "Time in seconds (e.g. 1.5); snapped to the comp's frames. Also accepts '12f' (frames) or timecode '0:00:01:15'.") =>
  z.union([z.number(), z.string()]).describe(desc);

export const color = (desc = "Color as '#RRGGBB', a name like 'white', or [r, g, b] with 0-1 components.") =>
  z.preprocess(parseJsonish, z.union([z.string(), z.array(z.number()).min(3).max(4)])).describe(desc);

export const vec = (desc: string) => z.preprocess(parseJsonish, z.array(z.preprocess(numberish, z.number())).min(1).max(4)).describe(desc);

export const scale = (desc = "Scale in percent: [100, 100], or one number for uniform scale.") =>
  z.preprocess((v) => numberish(parseJsonish(v)), z.union([z.number(), z.array(z.number()).min(1).max(3)])).describe(desc);

export const point = (desc = "[x, y] in pixels from the composition's top-left corner (add z for 3D layers).") => vec(desc);

/** Any JSON value (for set_property / keyframe values). */
export const anyValue = (desc: string) => z.preprocess(parseJsonish, z.any()).describe(desc);

const EASE_ALIASES: Record<string, string> = { easy_ease: "ease", ease_in_out: "ease", smooth: "ease", easeinout: "ease", easein: "ease_in", easeout: "ease_out", constant: "hold", step: "hold" };
const easingish = (v: unknown) => {
  if (typeof v !== "string") return v;
  const k = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return EASE_ALIASES[k] ?? k;
};

export const easing = z
  .preprocess(easingish, z.enum(["linear", "ease", "ease_in", "ease_out", "hold"]))
  .describe("linear | ease (slow in & out, natural) | ease_in (decelerate into the keyframe) | ease_out (accelerate out of it) | hold (jump)");

export const blendMode = z
  .string()
  .describe("Blend mode, e.g. normal, add, multiply, screen, overlay, soft_light, hard_light, color_dodge, difference, darken, lighten, luminosity.");

/** Options shared by every add_*_layer tool. */
export const layerCommon = {
  comp,
  name: z.string().optional().describe("Layer name."),
  position: point().optional(),
  scale: scale().optional(),
  rotation: num("Rotation in degrees.").optional(),
  opacity: num("Opacity 0-100.").optional(),
  start_time: time("When the layer starts, in seconds.").optional(),
  duration: time("How long the layer lasts, in seconds (default: until the comp ends). Make it match when the element is on screen.").optional(),
  parent: refValue.optional().describe("Parent layer name or index."),
  three_d: bool("Make it a 3D layer.").optional(),
  blend_mode: blendMode.optional(),
  label: refValue.optional().describe("Label color: 0-16 or a name like red, yellow, blue, green."),
};
