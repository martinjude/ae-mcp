import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShape } from "zod";
import { BridgeError, call } from "../bridge.js";

export type Category = "status" | "inspect" | "create" | "edit" | "animate" | "effects" | "project" | "render" | "scripting";

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  category: Category;
  input: ZodRawShape;
  /** Engine command; defaults to the tool name. */
  command?: string;
  readOnly?: boolean;
  destructive?: boolean;
  timeoutMs?: (args: any) => number;
  /** Custom implementation instead of a plain engine call. */
  handler?: (args: any) => Promise<CallToolResult>;
}

export function ok(result: unknown): CallToolResult {
  let warnings: string[] = [];
  if (result && typeof result === "object" && Array.isArray((result as any).warnings)) {
    warnings = (result as any).warnings;
    delete (result as any).warnings;
  }
  const head = warnings.length ? warnings.map((w) => `WARNING: ${String(w).replace(/\s*[\r\n]+\s*/g, " ")}`).join("\n") + "\n\n" : "";
  return { content: [{ type: "text", text: head + JSON.stringify(result, null, 1) }] };
}

export function fail(e: unknown): CallToolResult {
  if (e instanceof BridgeError) {
    const lines = [`Error [${e.code}]: ${e.message}`];
    if (e.hint) lines.push(`Hint: ${e.hint}`);
    if (e.details !== undefined) lines.push(`Details: ${JSON.stringify(e.details)}`);
    return { isError: true, content: [{ type: "text", text: lines.join("\n") }] };
  }
  const msg = e instanceof Error ? e.message : String(e);
  return { isError: true, content: [{ type: "text", text: `Error: ${msg}` }] };
}

/** Drop undefined keys so the engine can rely on "absent" meaning "not provided". */
export function clean(args: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) if (v !== undefined) out[k] = v;
  return out;
}

/** Tools exposed by this server process (respects AEMCP_DISABLE / AEMCP_READONLY); used by `batch`. */
const registered = new Map<string, ToolDef>();
export const registeredTool = (name: string) => registered.get(name);

export function registerTools(server: McpServer, defs: ToolDef[], opts: { disabled: Set<string>; readOnlyOnly: boolean }) {
  let count = 0;
  for (const def of defs) {
    if (opts.disabled.has(def.category) || opts.disabled.has(def.name)) continue;
    if (opts.readOnlyOnly && !def.readOnly) continue;
    registered.set(def.name, def);
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.input,
        annotations: {
          title: def.title,
          readOnlyHint: !!def.readOnly,
          destructiveHint: !!def.destructive,
          openWorldHint: false,
        },
      },
      (async (args: Record<string, unknown>) => {
        try {
          if (def.handler) return await def.handler(clean(args));
          const a = clean(args);
          const result = await call(def.command ?? def.name, a, { timeoutMs: def.timeoutMs?.(a) });
          return ok(result);
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    count++;
  }
  return count;
}
