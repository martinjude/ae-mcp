import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { SERVER_NAME, serverSpec } from "./paths.js";
import { BAD, DOT, OK } from "./term.js";

/*
 * Claude Code integration: find the `claude` executable and register this server with it.
 * All writes go through the official `claude mcp` CLI; ~/.claude.json is only read, to report
 * the current state (doctor) and to find stale per-folder registrations.
 */

export const CLAUDE_INSTALL_HINT = "npm install -g @anthropic-ai/claude-code   (or see https://claude.com/claude-code)";

function isFile(p: string) {
  try { return statSync(p).isFile(); } catch { return false; }
}

/** PATH plus the usual install locations: a Node process started by After Effects has a minimal PATH. */
export function searchDirs(): string[] {
  const home = homedir();
  const extra =
    process.platform === "win32"
      ? [join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "npm"), join(home, ".local", "bin")]
      : ["/opt/homebrew/bin", "/usr/local/bin", join(home, ".local", "bin"), join(home, ".claude", "local"), join(home, ".npm-global", "bin"), join(home, ".bun", "bin")];
  const dirs = [...(process.env.PATH ?? "").split(delimiter), ...extra, dirname(process.execPath)];
  return [...new Set(dirs.filter(Boolean))];
}

/** Environment for child processes: PATH extended with searchDirs() so `#!/usr/bin/env node` scripts work. */
export function childEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: searchDirs().join(delimiter) };
}

/** Absolute path of an executable, or null. Falls back to asking the user's login shell. */
export function resolveBin(name: string): string | null {
  const exts = process.platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const d of searchDirs()) for (const e of exts) if (isFile(join(d, name + e))) return join(d, name + e);
  if (process.platform !== "win32") {
    const r = spawnSync(process.env.SHELL || "/bin/zsh", ["-lic", `command -v ${name}`], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] });
    const hit = (r.stdout ?? "").split("\n").map((s) => s.trim()).filter((s) => s.startsWith("/")).pop();
    if (hit && isFile(hit)) return hit;
  }
  return null;
}

interface ServerEntry {
  type?: string;
  command?: string;
  args?: string[];
}

export interface ClaudeStatus {
  bin: string | null;
  /** User-scope registration (available in every folder). */
  user: { entry: ServerEntry; current: boolean; nodeExists: boolean } | null;
  /** Per-folder (local scope) registrations of the same name. `aeMcp` = it launches an ae-mcp build. */
  locals: { dir: string; entry: ServerEntry; aeMcp: boolean }[];
}

function claudeJsonPath() {
  return join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");
}

function readClaudeJson(): any {
  try { return JSON.parse(readFileSync(claudeJsonPath(), "utf8")); } catch { return null; }
}

const isAeMcpEntry = (e: ServerEntry | undefined) => !!e && Array.isArray(e.args) && e.args.some((a) => /dist[\\/]index\.js$/.test(String(a)));

export function claudeStatus(bin: string | null = resolveBin("claude")): ClaudeStatus {
  const cfg = readClaudeJson();
  const spec = serverSpec();
  const u: ServerEntry | undefined = cfg?.mcpServers?.[SERVER_NAME];
  const user = u
    ? { entry: u, current: u.command === spec.command && u.args?.[0] === spec.args[0], nodeExists: !!u.command && (existsSync(u.command) || !/[\\/]/.test(u.command)) }
    : null;
  const locals: ClaudeStatus["locals"] = [];
  for (const [dir, p] of Object.entries<any>(cfg?.projects ?? {})) {
    const e: ServerEntry | undefined = p?.mcpServers?.[SERVER_NAME];
    if (e) locals.push({ dir, entry: e, aeMcp: isAeMcpEntry(e) });
  }
  return { bin, user, locals };
}

/** True when `claude` started in `cwd` already has a working after-effects server configured. */
export function claudeHasServer(st: ClaudeStatus, cwd: string): boolean {
  if (st.locals.some((l) => l.dir === cwd)) return true;
  return !!st.user && st.user.nodeExists;
}

function quoteWin(a: string) {
  return /[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a;
}

function runClaude(bin: string, args: string[], cwd: string | undefined, log: (s: string) => void, dryRun: boolean): boolean {
  log(`  $ claude ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}${cwd ? `   (in ${cwd})` : ""}`);
  if (dryRun) return true;
  const win = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
  const r = win
    ? spawnSync([bin, ...args].map(quoteWin).join(" "), { cwd, env: childEnv(), encoding: "utf8", timeout: 60_000, shell: true })
    : spawnSync(bin, args, { cwd, env: childEnv(), encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || r.error?.message || "failed").trim();
    log(`    ${BAD} ${msg.split("\n").slice(0, 4).join("\n      ")}`);
    return false;
  }
  return true;
}

export interface LinkOptions {
  dryRun?: boolean;
  log?: (s: string) => void;
}

/**
 * Register this server with Claude Code at user scope (every folder), replacing a stale user entry,
 * then remove per-folder duplicates that point to an ae-mcp build (they shadow the user entry).
 */
export function linkClaude(opts: LinkOptions = {}): boolean {
  const log = opts.log ?? console.log;
  const dryRun = !!opts.dryRun;
  const st = claudeStatus();
  if (!st.bin) {
    log(`${BAD} Claude Code (\`claude\`) was not found. Install it: ${CLAUDE_INSTALL_HINT}`);
    return false;
  }
  const spec = serverSpec();
  let ok = true;
  if (st.user?.current && st.user.nodeExists) {
    log(`${OK} Claude Code: "${SERVER_NAME}" is already registered for all folders (user scope).`);
  } else {
    log(st.user ? `${DOT} Claude Code: updating the user-scope "${SERVER_NAME}" entry (it pointed to ${st.user.entry.args?.[0] ?? "?"}).` : `${DOT} Claude Code: registering "${SERVER_NAME}" for all folders (user scope).`);
    if (st.user) runClaude(st.bin, ["mcp", "remove", SERVER_NAME, "--scope", "user"], undefined, log, dryRun);
    ok = runClaude(st.bin, ["mcp", "add", "--scope", "user", SERVER_NAME, "--", spec.command, ...spec.args], undefined, log, dryRun);
    if (ok) log(`${OK} Claude Code: "${SERVER_NAME}" is available in every folder.`);
  }
  const dupes = st.locals.filter((l) => l.aeMcp);
  if (dupes.length) log(`${DOT} Removing ${dupes.length} per-folder registration(s) that the user-scope entry replaces:`);
  for (const d of dupes) {
    if (!existsSync(d.dir)) {
      log(`  - skipped ${d.dir} (folder no longer exists; harmless)`);
      continue;
    }
    runClaude(st.bin, ["mcp", "remove", SERVER_NAME, "--scope", "local"], d.dir, log, dryRun);
  }
  for (const o of st.locals.filter((l) => !l.aeMcp)) log(`  ! ${o.dir} has its own "${SERVER_NAME}" entry that is not ae-mcp; left unchanged.`);
  if (dryRun) log("(dry run: nothing was changed)");
  return ok;
}

export function unlinkClaude(opts: LinkOptions = {}): boolean {
  const log = opts.log ?? console.log;
  const st = claudeStatus();
  if (!st.bin) {
    log(`${BAD} Claude Code (\`claude\`) was not found.`);
    return false;
  }
  if (!st.user) {
    log(`${DOT} Claude Code: no user-scope "${SERVER_NAME}" entry.`);
    return true;
  }
  const ok = runClaude(st.bin, ["mcp", "remove", SERVER_NAME, "--scope", "user"], undefined, log, !!opts.dryRun);
  if (ok) log(`${OK} Claude Code: removed the user-scope "${SERVER_NAME}" entry.`);
  return ok;
}
