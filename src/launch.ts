import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { writeInstallInfo } from "./bridge.js";
import { CLAUDE_INSTALL_HINT, childEnv, claudeHasServer, claudeStatus, resolveBin } from "./clients.js";
import { getEngine } from "./engine.js";
import { hookScript, paths, readConfig, SERVER_NAME, SERVER_VERSION, serverSpec } from "./paths.js";
import { type ContextResult, defaultPermissionMode, ensureProjectContext, isProjectDir, type PermissionMode, readPermissionMode, RISKY_TOOLS } from "./project-context.js";
import "./skills.js"; // copies the enabled skills into .claude/skills when the project context is written
import { allTools } from "./tools/index.js";
import { BAD, DOT, OK } from "./term.js";

/*
 * `ae-mcp launch <claude|custom>`: start an assistant with After Effects already wired up.
 * In a terminal it runs in place; with --new-window it opens a terminal window and returns at once.
 * The panel's Claude tab runs it through dist/pty-host.js, which uses planLaunch(). This code must never call the bridge: when the panel runs it,
 * After Effects is blocked in system.callSystem until we exit, so a bridge call would deadlock.
 */

export const ASSISTANTS = { claude: "Claude Code", custom: "Custom command" } as const;
export type AssistantId = keyof typeof ASSISTANTS;

export interface LaunchOptions {
  client: AssistantId;
  cwd?: string;
  aep?: string;
  newWindow: boolean;
  dryRun: boolean;
  json?: boolean;
  passthrough: string[];
}

/** Tools pre-approved for a launched Claude Code session in the "standard" (default) or "all" mode. */
export function allowedToolRules(mode: PermissionMode = "standard"): string[] {
  return allTools.filter((t) => mode === "all" || !RISKY_TOOLS.includes(t.name)).map((t) => `mcp__${SERVER_NAME}__${t.name}`);
}

/** The project's permission mode (.claude/settings.json), else the default from config.json. */
export function permissionModeFor(o: { aep?: string }, cwd: string): PermissionMode {
  const dir = o.aep ? dirname(o.aep) : isProjectDir(cwd) ? cwd : null;
  return (dir && readPermissionMode(dir)) || defaultPermissionMode();
}

/** Claude Code flags for a permission mode. */
export function permissionArgs(mode: PermissionMode): string[] {
  if (mode === "yolo") return ["--permission-mode", "bypassPermissions"];
  if (mode === "ask") return [];
  if (mode === "all") return ["--allowedTools", `mcp__${SERVER_NAME}`];
  return ["--allowedTools", allowedToolRules(mode).join(",")];
}

/** Names of the tools that only look; the plan-mode hook (dist/hook.js) reads them from this file. */
export function writeReadonlyTools() {
  try {
    mkdirSync(paths.root, { recursive: true });
    writeFileSync(paths.readonlyTools, JSON.stringify(allTools.filter((t) => t.readOnly).map((t) => t.name)) + "\n", "utf8");
  } catch { /* the hook has a built-in list */ }
}

/**
 * Claude Code settings loaded by launched sessions (`--settings`): hooks that report to the AE panel
 * whether Claude is working on a turn, waiting for the user, or done. Nothing in the project changes.
 */
export function hookSettings() {
  const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;
  const cmd = (event: string) => ({ type: "command", command: `${q(process.execPath)} ${q(hookScript)} ${event}`, timeout: 10 });
  const hooks: Record<string, unknown[]> = Object.fromEntries(["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"].map((e) => [e, [{ hooks: [cmd(e)] }]]));
  // Plan mode: After Effects tools that only look run without asking; the others are refused (see hook.ts).
  hooks.PreToolUse = [{ matcher: `mcp__${SERVER_NAME}__.*`, hooks: [cmd("PreToolUse")] }];
  return { hooks };
}

function writeHookSettings() {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.claudeSettings, JSON.stringify(hookSettings(), null, 2) + "\n", "utf8");
}

export function parseLaunchArgs(argv: string[]): LaunchOptions {
  const dd = argv.indexOf("--");
  const own = dd >= 0 ? argv.slice(0, dd) : argv;
  const passthrough = dd >= 0 ? argv.slice(dd + 1) : [];
  const opts: LaunchOptions = { client: "claude", newWindow: false, dryRun: false, passthrough };
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a === "--cwd") opts.cwd = own[++i];
    else if (a === "--aep") opts.aep = own[++i];
    else if (a === "--new-window") opts.newWindow = true;
    else if (a === "--here") opts.newWindow = false;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--cols" || a === "--rows") i++; // pty-host options
    else if (a in ASSISTANTS) opts.client = a as AssistantId;
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}. Put options for the assistant after "--".`);
    else throw new Error(`Unknown assistant "${a}". Use: ${Object.keys(ASSISTANTS).join(", ")}.`);
  }
  return opts;
}

const isDir = (p?: string) => { try { return !!p && statSync(p).isDirectory(); } catch { return false; } };

export function workingDir(o: LaunchOptions): string {
  if (isDir(o.cwd)) return o.cwd!;
  if (o.aep && isDir(dirname(o.aep))) return dirname(o.aep);
  const w = readConfig().workingDir?.replace(/^~(?=$|[\\/])/, homedir());
  return isDir(w) ? w! : homedir();
}

export interface Plan {
  client: AssistantId;
  label: string;
  cwd: string;
  /** Extra environment variables. */
  env: Record<string, string>;
  /** Executable checked with `command -v` in new-window scripts (null for custom shell commands). */
  bin: string | null;
  /** Absolute fallback when the terminal's PATH lacks it. */
  binPath: string | null;
  args: string[];
  /** Custom commands are a shell string instead of bin + args. */
  shell?: string;
  mode?: PermissionMode;
  installHint: string;
  notes: string[];
}

function planFor(o: LaunchOptions, cwd: string): Plan {
  const notes: string[] = [];
  const base = { client: o.client, cwd, env: {} as Record<string, string> };
  if (o.client === "custom") {
    const tpl = readConfig().customCommand?.trim();
    if (!tpl) throw new Error(`No custom command set. Add one in the AE panel (Setup...) or as "customCommand" in ${paths.config}.`);
    const spec = serverSpec();
    // Placeholders are inserted already quoted (paths often contain spaces, e.g. "Application Support").
    const q = process.platform === "win32" ? cmdq : shq;
    const sub: Record<string, string> = { node: spec.command, server: spec.args[0], mcpConfig: paths.mcpConfig, cwd };
    const shell = tpl.replace(/\{(node|server|mcpConfig|cwd)\}/g, (_, k) => q(sub[k])) + (o.passthrough.length ? " " + o.passthrough.map(shq).join(" ") : "");
    return { ...base, label: ASSISTANTS.custom, bin: null, binPath: null, args: [], shell, installHint: "", notes };
  }
  const st = claudeStatus(null);
  const args = [...o.passthrough];
  if (!claudeHasServer(st, cwd)) {
    // Not registered for this folder: load it for this session only (`ae-mcp link` makes it permanent).
    args.push("--mcp-config", paths.mcpConfig);
    notes.push(`Loaded the ${SERVER_NAME} server for this session; run \`ae-mcp link\` to register it permanently.`);
  } else if (st.user && !st.user.current) {
    notes.push("Claude Code's registration points to another ae-mcp build; run `ae-mcp link` to update it.");
  }
  const mode = permissionModeFor(o, cwd);
  args.push(...permissionArgs(mode));
  // Activity hooks for the panel ("Claude is working... / needs you / done"), unless the user passes their own --settings.
  if (!o.passthrough.includes("--settings")) args.push("--settings", paths.claudeSettings);
  return { ...base, label: ASSISTANTS.claude, bin: "claude", binPath: resolveBin("claude"), args, installHint: CLAUDE_INSTALL_HINT, notes, mode };
}

/** Everything a launch needs, without starting anything: used by `launch` and the panel's terminal (pty-host). */
export function planLaunch(o: LaunchOptions): { plan: Plan; ctx: ContextResult | null } {
  const cwd = workingDir(o);
  if (!o.dryRun) {
    writeInstallInfo();
    writeReadonlyTools();
    getEngine();
    if (o.client === "claude") try { writeHookSettings(); } catch { /* the session still works without activity hooks */ }
  }
  const ctx = o.aep && !o.dryRun ? ensureProjectContext(o.aep) : null;
  return { plan: planFor(o, cwd), ctx };
}

function shq(s: string) {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
function cmdq(s: string) {
  return /^[\w@%+=:,./\\-]+$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
}

function posixScript(p: Plan, cwd: string): string {
  const lines = ["#!/bin/sh", `# Generated by ae-mcp ${SERVER_VERSION}: starts ${p.label} for After Effects. Safe to delete.`, `cd ${shq(cwd)} || exit 1`];
  if (p.shell) {
    lines.push(`echo "Starting: ${p.label}"`, `exec /bin/sh -c ${shq(p.shell)}`);
  } else {
    const bin = p.bin!;
    lines.push(
      `BIN="$(command -v ${bin} 2>/dev/null)"`,
      p.binPath ? `[ -n "$BIN" ] || BIN=${shq(p.binPath)}` : ":",
      `if [ -z "$BIN" ] || [ ! -x "$BIN" ]; then`,
      `  echo ${shq(`${p.label} (${bin}) is not installed or not on your PATH.`)}`,
      `  echo ${shq(`Install it:  ${p.installHint}`)}`,
      `  printf "Press Return to close. "; read -r _; exit 1`,
      `fi`,
      `exec "$BIN" ${p.args.map(shq).join(" ")}`,
    );
  }
  return lines.join("\n") + "\n";
}

function windowsScript(p: Plan, cwd: string): string {
  const lines = ["@echo off", `rem Generated by ae-mcp ${SERVER_VERSION}: starts ${p.label} for After Effects. Safe to delete.`, `cd /d ${cmdq(cwd)}`];
  if (p.shell) lines.push(p.shell);
  else {
    lines.push(
      `where ${p.bin} >nul 2>nul || (echo ${p.label} is not installed or not on PATH. & echo Install it: ${p.installHint} & pause & exit /b 1)`,
      `${p.bin} ${p.args.map(cmdq).join(" ")}`,
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** Open `script` in a new terminal window and return without waiting for it. */
function openTerminal(script: string): string {
  const cfg = readConfig();
  if (cfg.terminalCommand) {
    const cmd = cfg.terminalCommand.replace(/\{script\}/g, process.platform === "win32" ? cmdq(script) : shq(script));
    spawn(cmd, { shell: true, detached: true, stdio: "ignore", env: childEnv() }).unref();
    return "custom terminal";
  }
  if (process.platform === "darwin") {
    const app = cfg.terminal || "Terminal";
    const r = spawnSync("/usr/bin/open", ["-a", app, script], { encoding: "utf8", timeout: 15_000 });
    if (r.status !== 0) throw new Error(`Could not open ${app}: ${(r.stderr || r.error?.message || "").trim()}. Set "terminal" in ${paths.config}.`);
    return app;
  }
  if (process.platform === "win32") {
    spawn("cmd.exe", ["/c", "start", '"AE MCP"', "cmd.exe", "/k", cmdq(script)], { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).unref();
    return "Command Prompt";
  }
  for (const [bin, args] of [["x-terminal-emulator", ["-e", script]], ["gnome-terminal", ["--", script]], ["konsole", ["-e", script]], ["xterm", ["-e", script]]] as const) {
    if (resolveBin(bin)) { spawn(bin, [...args], { detached: true, stdio: "ignore" }).unref(); return bin; }
  }
  throw new Error(`No terminal found. Set "terminalCommand" in ${paths.config}, e.g. "alacritty -e {script}".`);
}

/** Runs `ae-mcp launch …`; returns the process exit code. */
export async function runLaunch(argv: string[]): Promise<number> {
  let o: LaunchOptions;
  try { o = parseLaunchArgs(argv); } catch (e: any) { console.error(`${BAD} ${e.message}`); return 2; }
  if (!argv.includes("--here") && !argv.includes("--new-window") && !process.stdout.isTTY) o.newWindow = true;
  let plan: Plan, ctx: ContextResult | null;
  try { ({ plan, ctx } = planLaunch(o)); } catch (e: any) { console.error(`${BAD} ${e.message}`); return 1; }
  const cwd = plan.cwd;
  if (o.json) {
    console.log(JSON.stringify({ plan, context: ctx }, null, 2));
    return 0;
  }

  if (o.newWindow) {
    const win = process.platform === "win32";
    const script = join(paths.launch, `${o.client}${win ? ".cmd" : ".command"}`);
    const body = win ? windowsScript(plan, cwd) : posixScript(plan, cwd);
    if (o.dryRun) {
      console.log(`# would write ${script} and open it in a new terminal window\n${body}`);
      return 0;
    }
    try {
      mkdirSync(paths.launch, { recursive: true });
      writeFileSync(script, body, "utf8");
      if (!win) chmodSync(script, 0o755);
      const where = openTerminal(script);
      console.log(`Opened ${plan.label} in ${where} (folder: ${cwd}${plan.mode ? `, permissions: ${plan.mode}` : ""}).`);
    } catch (e: any) {
      console.log(`${BAD} ${e.message}`);
      return 1;
    }
  } else {
    if (o.dryRun) {
      console.log(plan.shell ? `(in ${cwd}) ${plan.shell}` : `(in ${cwd}) ${[plan.binPath ?? plan.bin!, ...plan.args].map(shq).join(" ")}`);
      return 0;
    }
    if (!plan.shell && !plan.binPath) {
      console.error(`${BAD} ${plan.label} (\`${plan.bin}\`) was not found. Install it: ${plan.installHint}`);
      return 1;
    }
    for (const n of plan.notes) console.error(`ae-mcp: ${n}`);
    const child = plan.shell
      ? spawn(plan.shell, { cwd, stdio: "inherit", shell: true, env: childEnv() })
      : spawn(plan.binPath!, plan.args, { cwd, stdio: "inherit", env: childEnv(), shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(plan.binPath!) });
    // Let the child handle Ctrl+C itself.
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => {});
    return await new Promise<number>((res) => {
      child.on("exit", (code, signal) => res(code ?? (signal ? 1 : 0)));
      child.on("error", (e) => { console.error(`${BAD} ${e.message}`); res(1); });
    });
  }
  for (const n of plan.notes) console.log(`  ${n}`);
  if (ctx?.written.length) console.log(`  Project context: ${ctx.dir}/.claude`);
  for (const w of ctx?.warnings ?? []) console.log(`  ! ${w}`);
  return 0;
}
