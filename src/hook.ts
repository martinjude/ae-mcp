#!/usr/bin/env node
/*
 * Claude Code hook for sessions started by ae-mcp (`claude --settings <ae-mcp>/claude-settings.json`).
 *
 * 1. Activity: records whether the session is working on a turn, planning, idle, or waiting for the user,
 *    in bridge/sessions/<session>.json, so the AE MCP panel can tell the user when to keep their hands
 *    off After Effects (and the robot can act it out).
 * 2. Plan mode (PreToolUse on mcp__after-effects__*): plan mode is for creative direction. Tools that only
 *    look run without a permission prompt; tools that change the project or run scripts are refused with
 *    a reason the model reads, so the user is never asked to approve something during planning.
 *
 * Kept tiny (no MCP imports): it runs on every prompt, stop and After Effects tool call. Never fails;
 * prints nothing except a PreToolUse decision (UserPromptSubmit output would be added to the prompt).
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths, SERVER_NAME } from "./paths.js";

const PREFIX = `mcp__${SERVER_NAME}__`;
/** Allowed in plan mode although not read-only: they don't touch the After Effects project. */
const PLAN_OK = ["project_notes", "reply_comment"];
/** Fallback when readonly-tools.json hasn't been written yet. */
const READ_ONLY_FALLBACK = [
  "ae_status", "get_selection", "get_project", "get_composition", "get_layer", "get_properties", "list_effects", "list_fonts",
  "capture_frame", "list_comments", "get_skill",
];

export const PLAN_DENY_REASON =
  "Plan mode is for creative direction: look (ae_status, get_* tools, capture_frame, list_comments, get_skill) and discuss timing, " +
  "easing, layout and look with the user. Don't change the After Effects project or run scripts until the plan is approved; " +
  "describe the change in your plan instead.";

function readOnlyTools(): string[] {
  try {
    const list = JSON.parse(readFileSync(paths.readonlyTools, "utf8"));
    if (Array.isArray(list) && list.length) return list;
  } catch { /* not written yet */ }
  return READ_ONLY_FALLBACK;
}

/** The PreToolUse decision for an After Effects tool in plan mode, or null to let the normal rules apply. */
export function planDecision(toolName: string, mode: string | undefined, toolInput?: any): { decision: "allow" | "deny"; reason: string } | null {
  if (mode !== "plan" || !toolName.startsWith(PREFIX)) return null;
  const tool = toolName.slice(PREFIX.length);
  const ro = readOnlyTools();
  if (ro.includes(tool) || PLAN_OK.includes(tool)) return { decision: "allow", reason: "Read-only After Effects tool: allowed while planning." };
  if (tool === "batch") {
    const ops: any[] = Array.isArray(toolInput?.operations) ? toolInput.operations : [];
    if (ops.length && ops.every((o) => ro.includes(String(o?.tool ?? "")))) return { decision: "allow", reason: "Batch of read-only tools: allowed while planning." };
  }
  return { decision: "deny", reason: `${tool} changes the project. ${PLAN_DENY_REASON}` };
}

function main() {
  let input: Record<string, any> = {};
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { /* no stdin */ }
  const event = String(process.argv[2] ?? input.hook_event_name ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const mode: string | undefined = typeof input.permission_mode === "string" ? input.permission_mode : undefined;

  if (event === "pretooluse") {
    const d = planDecision(String(input.tool_name ?? ""), mode, input.tool_input);
    if (d) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: d.decision, permissionDecisionReason: d.reason } }));
    }
  }

  const id = String(input.session_id ?? "unknown").replace(/[^\w.-]/g, "_").slice(0, 80);
  const file = join(paths.sessions, `${id}.json`);
  if (event === "sessionend") {
    try { unlinkSync(file); } catch { /* not there */ }
    return;
  }
  let prev: Record<string, any> = {};
  try { prev = JSON.parse(readFileSync(file, "utf8")); } catch { /* first event */ }
  let state: string = prev.state ?? "idle";
  let message: string | undefined;
  const busy = mode === "plan" ? "planning" : "working";
  if (event === "userpromptsubmit") state = busy;
  else if (event === "pretooluse") {
    // Shift+Tab can switch plan mode on or off between prompts: keep the panel in sync.
    if (prev.state === "working" || prev.state === "planning") state = busy;
    else if (prev.state === "waiting") state = busy; // the user answered a prompt
    else return;
  } else if (event === "stop" || event === "sessionstart") state = "idle";
  else if (event === "notification") {
    const msg = String(input.message ?? "");
    // "Claude is waiting for your input" (idle) vs. a permission request mid-turn.
    if (input.notification_type === "idle_prompt" || /waiting for your input/i.test(msg)) state = "idle";
    else { state = "waiting"; message = msg.slice(0, 200); }
  } else return;
  const now = Date.now();
  const active = (s: string | undefined) => s === "working" || s === "waiting" || s === "planning";
  const turnStartedAt = state === "idle" ? undefined : active(prev.state) ? prev.turnStartedAt ?? now : now;
  // When a turn ends, the panel shows "done, your turn" for a few seconds.
  const finishedAt = state === "idle" && active(prev.state) ? now : prev.finishedAt;
  const out = {
    session: id, cwd: input.cwd ?? prev.cwd, state, mode: mode ?? prev.mode, since: state === prev.state ? prev.since ?? now : now,
    turnStartedAt, finishedAt, message, time: now,
  };
  mkdirSync(paths.sessions, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(out).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
  renameSync(`${file}.tmp`, file);
}

// Run as a hook (node dist/hook.js <Event>), not when imported by tests.
if (process.argv[1] && /hook\.js$/.test(process.argv[1])) {
  try { main(); } catch { /* never block Claude Code */ }
}
