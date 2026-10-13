import { z } from "zod";
import { BridgeError, call } from "../bridge.js";
import { bool, parseJsonish } from "../schemas.js";
import { clean, ok, registeredTool, type ToolDef } from "./registry.js";

/** Tools that can't run inside a batch: they render, touch files, or have their own server-side logic. */
const NOT_IN_BATCH = new Set(["batch", "undo", "project_file", "render_composition", "run_extendscript"]);

export const batchTools: ToolDef[] = [
  {
    name: "batch",
    title: "Run several operations in one step",
    category: "edit",
    description:
      "Run up to 50 tool calls in one round trip and ONE undo step - e.g. build a whole title card (comp, background, text, shapes, animation) at once. " +
      "Each operation is {tool, args} where args are exactly what that tool accepts. Results come back in order. By default it stops at the first error; " +
      "earlier operations stay applied (one `undo` reverts the whole batch). Not allowed inside: capture_frame, render_composition, project_file, " +
      "run_extendscript, undo, ae_status, project_notes.",
    input: {
      operations: z
        .preprocess(
          parseJsonish,
          z.array(
            z.object({
              tool: z.string().describe("Tool name, e.g. 'add_text_layer'."),
              args: z.preprocess(parseJsonish, z.record(z.any())).optional().describe("Arguments for that tool."),
            }),
          ).min(1).max(50),
        )
        .describe('Operations in order, e.g. [{"tool": "add_solid_layer", "args": {"name": "BG", "color": "#101820"}}, {"tool": "add_text_layer", "args": {"text": "Hello"}}].'),
      stop_on_error: bool("Stop at the first failing operation (default true).").optional(),
    },
    handler: async (a) => {
      const problems: string[] = [];
      const notes: string[] = [];
      const ops: { tool: string; command: string; args: Record<string, unknown> }[] = [];
      (a.operations as { tool: string; args?: Record<string, unknown> }[]).forEach((op, i) => {
        const name = String(op.tool ?? "").trim();
        const def = registeredTool(name);
        if (!def) return problems.push(`#${i + 1} "${name}": unknown tool.`);
        if (def.handler || NOT_IN_BATCH.has(name)) return problems.push(`#${i + 1} "${name}": can't run inside batch; call it on its own.`);
        const args = op.args ?? {};
        const parsed = z.object(def.input).safeParse(args);
        if (!parsed.success) {
          return problems.push(`#${i + 1} ${name}: ${parsed.error.issues.map((x) => `${x.path.join(".") || "args"}: ${x.message}`).join("; ")}`);
        }
        const unknown = Object.keys(args).filter((k) => !(k in def.input));
        if (unknown.length) notes.push(`#${i + 1} ${name}: ignored unknown argument(s) ${unknown.join(", ")}.`);
        ops.push({ tool: name, command: def.command ?? def.name, args: clean(parsed.data as Record<string, unknown>) });
      });
      if (problems.length) throw new BridgeError("BAD_BATCH", `${problems.length} operation(s) are invalid, so nothing was run.`, problems.join("\n"));
      const timeoutMs = Math.min(10 * 60_000, ops.reduce((t, op) => t + (registeredTool(op.tool)?.timeoutMs?.(op.args) ?? 30_000), 0));
      const result = await call<any>("batch", { operations: ops.map(({ command, args }) => ({ command, args })), stop_on_error: a.stop_on_error }, { timeoutMs });
      if (notes.length && result && typeof result === "object") result.warnings = [...(result.warnings ?? []), ...notes];
      return ok(result);
    },
  },
];
