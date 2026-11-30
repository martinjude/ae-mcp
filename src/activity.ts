import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { paths } from "./paths.js";

/*
 * What Claude is doing, for the AE MCP Bridge panel: each request carries a short human label, the
 * server's presence file says which command is in flight and which ran last, and Claude Code hooks
 * (sessions launched by ae-mcp) say whether a turn is in progress or waiting for the user.
 */

export type ActivityKind = "inspect" | "edit" | "render" | "file";

export interface Activity {
  command: string;
  label: string;
  kind: ActivityKind;
}

const READ_ONLY = new Set([
  "status", "project_snapshot", "get_selection", "get_project", "get_composition", "get_layer", "get_properties",
  "list_effects", "list_fonts", "capture_frame", "capture_frames",
  "project_info", "comment_target", "comment_locate", "comment_focus",
]);

const short = (v: unknown, max = 32) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "..." : s;
};
const quoted = (v: unknown, max = 28) => `"${short(v, max)}"`;
const many = (v: unknown) => (Array.isArray(v) ? (v.length > 2 ? `${short(v[0], 20)} +${v.length - 1}` : v.map((x) => short(x, 20)).join(", ")) : v === undefined ? "the selection" : short(v, 24));
const words = (s: unknown) => String(s ?? "").replace(/_/g, " ");

function labelFor(command: string, a: Record<string, any>): string {
  const L = a.layer !== undefined ? short(a.layer, 24) : null;
  const P = a.property !== undefined ? short(a.property, 24) : null;
  const on = L ? (P ? `${L} > ${P}` : L) : P ?? "";
  switch (command) {
    case "status": return "Checking After Effects";
    case "project_snapshot": return "Reading the project overview";
    case "get_selection": return "Looking at your selection";
    case "get_project": return "Listing project items";
    case "get_composition": return "Inspecting the composition";
    case "get_layer": return `Inspecting ${L ?? "a layer"}`;
    case "get_properties": return `Exploring the properties of ${L ?? "a layer"}`;
    case "list_effects": return "Searching effects";
    case "list_fonts": return "Searching fonts";
    case "capture_frame": return "Looking at a frame";
    case "capture_frames": return `Looking at ${Array.isArray(a.output_paths) ? a.output_paths.length : "several"} frames`;
    case "create_composition": return `Creating the composition ${quoted(a.name ?? "Comp")}`;
    case "set_composition": return `Changing composition settings (${Object.keys(a).filter((k) => k !== "comp").map(words).join(", ") || "nothing"})`;
    case "add_text_layer": return `Adding the text ${quoted(a.text ?? "Text")}`;
    case "add_shape_layer": return `Adding a ${words(a.shape ?? "shape")} layer${a.name ? ` ${quoted(a.name)}` : ""}`;
    case "add_solid_layer": return `Adding a solid${a.name ? ` ${quoted(a.name)}` : ""}`;
    case "add_null_layer": return `Adding a null${a.name ? ` ${quoted(a.name)}` : ""}`;
    case "add_adjustment_layer": return "Adding an adjustment layer";
    case "add_camera_layer": return "Adding a camera";
    case "add_light_layer": return "Adding a light";
    case "import_file": return `Importing ${short(basename(String(a.path ?? "a file")), 30)}`;
    case "add_project_item_to_comp": return `Adding ${quoted(a.item)} to the composition`;
    case "set_layer": return `Changing ${L ?? "a layer"} (${Object.keys(a).filter((k) => k !== "comp" && k !== "layer" && k !== "time").map(words).join(", ")})`;
    case "layer_operation":
      return a.operation === "trim_to_visible" ? `Trimming ${many(a.layers)} to the visible frames` : `${words(a.operation)}: ${many(a.layers)}`;
    case "precompose_layers": return `Precomposing ${many(a.layers)}`;
    case "set_property": return `Setting ${on}`;
    case "update_text": return `Editing the text of ${L ?? "a layer"}`;
    case "add_mask": return `Adding a mask to ${L ?? "a layer"}`;
    case "add_marker": return `Adding a marker${a.comment ? ` ${quoted(a.comment)}` : ""}`;
    case "edit_shape": return `Editing the shape ${L ?? ""}`.trim();
    case "arrange_layers": return `${words(a.operation)}: ${many(a.layers)}`;
    case "set_keyframes": return `Keyframing ${on}${Array.isArray(a.keyframes) ? ` (${a.keyframes.length} keys)` : ""}`;
    case "remove_keyframes": return `Removing keyframes from ${on}`;
    case "set_expression": return `Writing an expression on ${on}`;
    case "quick_animate": return `Animating ${L ?? "a layer"}: ${words(a.animation)}`;
    case "text_animator": return `Animating the text ${L ?? ""}${a.preset ? `: ${words(a.preset)}` : ""}`;
    case "edit_keyframes": return `Refining keyframes${on ? ` on ${on}` : " (your selection)"}`;
    case "copy_animation": return `Copying ${quoted(a.from_layer)} onto ${many(a.layers)}`;
    case "apply_effect": return `Adding ${short(a.effect, 24)} to ${L ?? "a layer"}`;
    case "manage_effect": return `${words(a.operation)} effect ${short(a.effect, 24)}`;
    case "layer_styles": return `Adding layer styles to ${L ?? "a layer"}`;
    case "manage_project_item": return `${words(a.operation)} ${a.item !== undefined ? quoted(a.item) : "project item"}`;
    case "project_file": return `${words(a.operation === "info" ? "Checking" : a.operation)} the project file`;
    case "render_composition": return a.list_templates ? "Listing render templates" : "Rendering (After Effects is busy until it finishes)";
    case "undo": return `Undoing ${a.steps ?? 1} step(s)`;
    case "run_extendscript": return "Running a custom script";
    case "project_info": return "Checking the open project";
    case "comment_target": return "Reading your selection for a comment";
    case "comment_locate": return "Finding what the comments point at";
    case "comment_focus": return "Showing a comment's target";
    case "batch": {
      const ops: { command?: string }[] = Array.isArray(a.operations) ? a.operations : [];
      const names = [...new Set(ops.map((o) => words(o.command)))];
      return `Running ${ops.length} steps (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""})`;
    }
    default: return words(command);
  }
}

export function describeCall(command: string, args: Record<string, unknown> = {}): Activity {
  let label = labelFor(command, args as Record<string, any>);
  if (args.comp !== undefined && !READ_ONLY.has(command) && command !== "batch") label += ` in ${quoted(args.comp, 24)}`;
  const kind: ActivityKind = READ_ONLY.has(command) ? "inspect" : command === "render_composition" ? "render" : command === "project_file" ? "file" : "edit";
  return { command, label: short(label, 90), kind };
}

/* ------------------------------------------------------------------ Claude Code sessions (hooks) */

export interface SessionState {
  session: string;
  cwd?: string;
  state: "working" | "idle" | "waiting";
  since: number;
  turnStartedAt?: number;
  finishedAt?: number;
  message?: string;
  time: number;
}

export const sessionsDir = () => paths.sessions;

/** Sessions reported by Claude Code hooks recently (stale files are ignored). */
export function readSessions(maxAgeMs = 6 * 60 * 60 * 1000): SessionState[] {
  const dir = sessionsDir();
  if (!existsSync(dir)) return [];
  const out: SessionState[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, f), "utf8")) as SessionState;
      if (s && Date.now() - s.time < maxAgeMs) out.push(s);
    } catch { /* being written */ }
  }
  return out;
}

/** A Claude Code turn is in progress somewhere (it may send a command at any moment). */
export function turnInProgress(): boolean {
  return readSessions(30 * 60 * 1000).some((s) => s.state === "working" || s.state === "waiting");
}
