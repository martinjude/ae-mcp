#!/usr/bin/env node
/*
 * Claude Code hook for sessions started by ae-mcp (`claude --settings <ae-mcp>/claude-settings.json`).
 * Records whether the session is working on a turn, idle, or waiting for the user, in
 * bridge/sessions/<session>.json, so the AE MCP Bridge panel can tell the user when to keep their
 * hands off After Effects. Kept tiny (no MCP imports): it runs on every prompt and every stop.
 * Never fails and prints nothing (UserPromptSubmit output would be added to the prompt).
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "./paths.js";

function main() {
  let input: Record<string, any> = {};
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { /* no stdin */ }
  const event = String(process.argv[2] ?? input.hook_event_name ?? "").toLowerCase().replace(/[^a-z]/g, "");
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
  if (event === "userpromptsubmit") state = "working";
  else if (event === "stop" || event === "sessionstart") state = "idle";
  else if (event === "notification") {
    const msg = String(input.message ?? "");
    // "Claude is waiting for your input" (idle) vs. a permission request mid-turn.
    if (input.notification_type === "idle_prompt" || /waiting for your input/i.test(msg)) state = "idle";
    else { state = "waiting"; message = msg.slice(0, 200); }
  } else return;
  const now = Date.now();
  const turnStartedAt = state === "idle" ? undefined : prev.state === "working" || prev.state === "waiting" ? prev.turnStartedAt ?? now : now;
  // When a turn ends, the panel shows "done, your turn" for a few seconds.
  const finishedAt = state === "idle" && (prev.state === "working" || prev.state === "waiting") ? now : prev.finishedAt;
  const out = { session: id, cwd: input.cwd, state, since: state === prev.state ? prev.since ?? now : now, turnStartedAt, finishedAt, message, time: now };
  mkdirSync(paths.sessions, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(out).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
  renameSync(`${file}.tmp`, file);
}

try { main(); } catch { /* never block Claude Code */ }
