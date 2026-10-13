import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { BridgeError, call } from "../bridge.js";
import { preparePreview } from "../image.js";
import { paths } from "../paths.js";
import { bool, comp, int, num, time } from "../schemas.js";
import { fail, type ToolDef } from "./registry.js";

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
      "Render one frame of a composition and return it as an image so you can SEE the result. Use it after visual changes to check layout, " +
      "colors and animation poses (capture several times to check motion).",
    input: {
      comp,
      time: time("Time to render (default: the composition's current time).").optional(),
      max_size: int("Longest side of the returned image in pixels (default 1024, max 2048).").optional(),
      transparent: bool("Keep transparency instead of showing the comp background color.").optional(),
      save_to: z.string().optional().describe("Also save the full-resolution PNG to this absolute path."),
    },
    handler: async (args) => {
      mkdirSync(paths.captures, { recursive: true });
      const file = join(paths.captures, `${Date.now()}-${process.pid}.png`);
      try {
        const info = await call("capture_frame", { comp: args.comp, time: args.time, output_path: file }, { timeoutMs: 120_000 });
        await waitForFile(file, 60_000);
        if (args.save_to) {
          mkdirSync(dirname(args.save_to), { recursive: true });
          copyFileSync(file, args.save_to);
        }
        const bg = args.transparent || !Array.isArray(info?.bgColor) ? null : ([info.bgColor[0], info.bgColor[1], info.bgColor[2]] as [number, number, number]);
        const max = Math.min(2048, Math.max(64, args.max_size ?? 1024));
        const img = preparePreview(readFileSync(file), max, bg);
        return {
          content: [
            { type: "image", data: img.data.toString("base64"), mimeType: "image/png" },
            { type: "text", text: JSON.stringify({ ...info, path: undefined, previewSize: [img.width, img.height], savedTo: args.save_to }) },
          ],
        };
      } catch (e) {
        return fail(e);
      } finally {
        try { unlinkSync(file); } catch { /* not written */ }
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
