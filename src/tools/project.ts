import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { BridgeError, call } from "../bridge.js";
import { contactSheet, preparePreview } from "../image.js";
import { paths } from "../paths.js";
import { addNote, type Brief, ensureProjectContext, projectContextEnabled, scheduleRefresh, type Snapshot, targetForAep, writeBrief } from "../project-context.js";
import { bool, comp, int, num, parseJsonish, time } from "../schemas.js";
import { fail, ok, type ToolDef } from "./registry.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** saveFrameToPng may finish asynchronously in newer AE versions: wait until the file stops growing. */
async function waitForFile(file: string, timeoutMs: number) {
  const start = Date.now();
  let last = -1;
  while (Date.now() - start < timeoutMs) {
    if (existsSync(file)) {
      const size = statSync(file).size;
      if (size > 0 && size === last) return;
      last = size;
    }
    await sleep(120);
  }
  throw new BridgeError("CAPTURE_FAILED", "After Effects did not write the frame image in time.", "Try again; very heavy compositions can take a while to render a frame.");
}

export const projectTools: ToolDef[] = [
  {
    name: "capture_frame",
    title: "Look at a frame",
    category: "inspect",
    readOnly: true,
    description:
      "Render a frame of a composition and return it as an image so you can SEE the result. Use it after visual changes to check layout, " +
      "colors and poses. To check MOTION in one look, pass `frames: 6` (evenly spread over the work area) or `times: [0, 0.5, 1]`: " +
      "you get one contact-sheet image, frames left to right then top to bottom.",
    input: {
      comp,
      time: time("Time to render (default: the composition's current time).").optional(),
      frames: int("Contact sheet: this many frames (2-12) evenly spread over the work area.").optional(),
      times: z.preprocess(parseJsonish, z.array(time()).min(1).max(12)).optional().describe("Contact sheet: these times (max 12)."),
      max_size: int("Longest side of the returned image in pixels (default 1024, contact sheets 1536; max 2048).").optional(),
      transparent: bool("Keep transparency instead of showing the comp background color.").optional(),
      save_to: z.string().optional().describe("Also save the full-resolution PNG to this absolute path (single frame only)."),
    },
    handler: async (args) => {
      mkdirSync(paths.captures, { recursive: true });
      const multi = Array.isArray(args.times) ? args.times.length : args.frames ? Math.max(1, Math.min(12, args.frames)) : 0;
      const stamp = `${Date.now()}-${process.pid}`;
      const files = multi ? Array.from({ length: multi }, (_, i) => join(paths.captures, `${stamp}-${i}.png`)) : [join(paths.captures, `${stamp}.png`)];
      try {
        const info = multi
          ? await call("capture_frames", { comp: args.comp, times: args.times, output_paths: files }, { timeoutMs: 60_000 + multi * 60_000 })
          : await call("capture_frame", { comp: args.comp, time: args.time, output_path: files[0] }, { timeoutMs: 120_000 });
        for (const f of files) await waitForFile(f, 60_000);
        const bg = args.transparent || !Array.isArray(info?.bgColor) ? null : ([info.bgColor[0], info.bgColor[1], info.bgColor[2]] as [number, number, number]);
        if (multi) {
          const max = Math.min(2048, Math.max(256, args.max_size ?? 1536));
          const sheet = contactSheet(files.map((f) => readFileSync(f)), max, bg);
          return {
            content: [
              { type: "image", data: sheet.data.toString("base64"), mimeType: "image/png" },
              { type: "text", text: JSON.stringify({ comp: info.comp, contactSheet: { cols: sheet.cols, rows: sheet.rows, order: "left to right, top to bottom" }, times: info.times, size: [info.width, info.height] }) },
            ],
          };
        }
        if (args.save_to) {
          mkdirSync(dirname(args.save_to), { recursive: true });
          copyFileSync(files[0], args.save_to);
        }
        const max = Math.min(2048, Math.max(64, args.max_size ?? 1024));
        const img = preparePreview(readFileSync(files[0]), max, bg);
        return {
          content: [
            { type: "image", data: img.data.toString("base64"), mimeType: "image/png" },
            { type: "text", text: JSON.stringify({ ...info, path: undefined, previewSize: [img.width, img.height], savedTo: args.save_to }) },
          ],
        };
      } catch (e) {
        return fail(e);
      } finally {
        for (const f of files) try { unlinkSync(f); } catch { /* not written */ }
      }
    },
  },
  {
    name: "render_composition",
    title: "Render a composition to a file",
    category: "render",
    description:
      "Add a composition to the Render Queue and render it to a file. After Effects is blocked while rendering. " +
      "Use list_templates: true to see available render settings / output module templates (names may be localized).",
    input: {
      comp,
      output_path: z.string().optional().describe("Absolute output path, e.g. /Users/me/Desktop/intro.mp4. The template may change the extension."),
      output_module_template: z.string().optional().describe("Output module template, e.g. 'H.264 - Match Render Settings - 15 Mbps' (AE 2023+) or 'Lossless'."),
      render_settings_template: z.string().optional().describe("Render settings template, e.g. 'Best Settings'."),
      work_area_only: bool("Render only the work area.").optional(),
      start: bool("Start rendering now (default true). false only queues it.").optional(),
      list_templates: bool("Only list available templates; renders nothing.").optional(),
      timeout_minutes: num("How long to wait for the render (default 30).").optional(),
    },
    timeoutMs: (a) => Math.max(1, a.timeout_minutes ?? 30) * 60_000,
  },
  {
    name: "manage_project_item",
    title: "Organize project items",
    category: "project",
    destructive: true,
    description: "Rename, delete, move to a folder, duplicate (compositions), open in viewer (compositions), or create a folder in the Project panel.",
    input: {
      operation: z.enum(["rename", "delete", "move_to_folder", "duplicate", "open", "create_folder", "inspect"]),
      item: z.union([z.string(), z.number()]).optional().describe("Item name or id (not needed for create_folder)."),
      new_name: z.string().optional().describe("New name (rename, duplicate, create_folder)."),
      folder: z.string().optional().describe("Destination folder name ('root' for the top level). Created if missing."),
    },
  },
  {
    name: "project_file",
    title: "Save, open or create projects",
    category: "project",
    destructive: true,
    description:
      "Project file operations: info, save, save_as (path), open (path), new. open/new refuse to discard unsaved changes unless discard_unsaved is true " +
      "- always ask the user before discarding.",
    input: {
      operation: z.enum(["info", "save", "save_as", "open", "new"]),
      path: z.string().optional().describe("Absolute .aep path for save_as / open (or save of a never-saved project)."),
      discard_unsaved: bool("Allow open/new to throw away unsaved changes.").optional(),
    },
    timeoutMs: () => 180_000,
    handler: async (args) => {
      const result = await call<any>("project_file", args, { timeoutMs: 180_000 });
      // Saving or opening gives the project a folder: create/refresh its .claude context.
      if (args.operation !== "info") scheduleRefresh(result?.path ?? result?.project?.path, true);
      return ok(result);
    },
  },
  {
    name: "project_notes",
    title: "Project memory (.claude/CLAUDE.md)",
    category: "project",
    description:
      "Read or update this After Effects project's memory: .claude/CLAUDE.md next to the .aep, which Claude Code loads in later sessions. It holds the user's " +
      "Project brief (style, rhythm/tempo, brand, audience, delivery, instructions), a generated snapshot (comps, markers, fonts, colors, footage) and Notes. " +
      "operation: read | add_note | set_brief | refresh. When the user describes the project's style, rhythm, tempo (BPM), brand, audience or delivery, save it " +
      "with set_brief (only the fields given change). When you settle a convention or the user states a preference, record it with add_note. Needs a saved project.",
    input: {
      operation: z.enum(["read", "add_note", "set_brief", "refresh"]),
      text: z.string().optional().describe("For add_note: one concise note, e.g. 'Titles: Inter Bold 120 px, white, cascade_in 0.8s'."),
      brief: z
        .preprocess(
          parseJsonish,
          z.object({
            style: z.string().optional().describe("Visual style, mood, references."),
            rhythm: z.string().optional().describe("Pacing, cutting on beats, typical animation lengths, easing feel."),
            bpm: z.union([z.number(), z.string()]).optional().describe("Music tempo in BPM (beat = 60/BPM s)."),
            brand: z.string().optional().describe("Colors, fonts, logo rules."),
            audience: z.string().optional().describe("Audience and tone of voice."),
            delivery: z.string().optional().describe("Formats, sizes, frame rate, durations, safe areas, captions."),
            instructions: z.string().optional().describe("Do's and don'ts for Claude in this project."),
          }),
        )
        .optional()
        .describe("For set_brief: the fields to change (an empty string clears one). Keep the user's wording; don't drop what they wrote before unless asked."),
    },
    handler: async (args) => {
      if (!projectContextEnabled()) {
        throw new BridgeError("CONTEXT_DISABLED", "Project context files are turned off on this machine.", "Remove AEMCP_PROJECT_CONTEXT=0 or set \"projectContext\": true in the ae-mcp config.json.");
      }
      if (args.operation === "add_note" && !String(args.text ?? "").trim()) throw new BridgeError("BAD_VALUE", "Pass `text` for add_note.");
      if (args.operation === "set_brief" && !(args.brief && Object.keys(args.brief).length)) throw new BridgeError("BAD_VALUE", "Pass `brief` with the fields to set, e.g. {rhythm: 'Cuts on every beat', bpm: 120}.");
      const snap = await call<Snapshot>("project_snapshot", {}, { timeoutMs: 30_000 });
      const aep = snap?.project?.path;
      if (!aep) throw new BridgeError("PROJECT_NOT_SAVED", "The After Effects project has never been saved, so it has no folder for notes.", "Ask the user where to save it, then project_file {operation: 'save_as', path: '/.../Name.aep'}.");
      const ctx = ensureProjectContext(aep, snap);
      if (!ctx) throw new BridgeError("NO_PROJECT_FOLDER", `The project folder (${dirname(aep)}) can't hold a .claude folder (home folder, root, or not writable).`);
      if (args.operation === "add_note") addNote(aep, String(args.text));
      if (args.operation === "set_brief") writeBrief(targetForAep(aep)!, args.brief as Brief);
      return ok({
        file: ctx.claudeMd,
        written: ctx.written.length ? ctx.written : undefined,
        warnings: ctx.warnings.length ? ctx.warnings : undefined,
        content: args.operation === "refresh" ? undefined : readFileSync(ctx.claudeMd, "utf8"),
        added: args.operation === "add_note" ? args.text : undefined,
        briefUpdated: args.operation === "set_brief" ? Object.keys(args.brief) : undefined,
      });
    },
  },
  {
    name: "undo",
    title: "Undo",
    category: "edit",
    description: "Undo the last change(s) in After Effects. Each tool call that modifies the project is a single undo step.",
    input: { steps: int("How many steps to undo (default 1, max 20).").optional() },
  },
  {
    name: "run_extendscript",
    title: "Run ExtendScript (advanced)",
    category: "scripting",
    destructive: true,
    description:
      "LAST RESORT: run raw ExtendScript (ES3 JavaScript, After Effects scripting API) for things no other tool covers. Use `return` to send back a value; " +
      "AE objects are summarized automatically. Helpers: aemcp.findComp(nameOrUndefined), aemcp.findLayer(comp, nameOrIndex), aemcp.resolveProperty(layer, path). " +
      "No let/const/arrow functions/JSON. Runs inside one undo group.",
    input: {
      code: z.string().describe("ExtendScript code, e.g. 'var c = aemcp.findComp(); return c.numLayers;'"),
      depth: int("How deep to serialize returned objects (default 3).").optional(),
      timeout_seconds: num("Max seconds to wait (default 60).").optional(),
    },
    timeoutMs: (a) => Math.max(5, a.timeout_seconds ?? 60) * 1000,
  },
];
