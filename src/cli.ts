import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { connection, writeInstallInfo } from "./bridge.js";
import { claudeStatus, linkClaude, resolveBin, unlinkClaude } from "./clients.js";
import { getEngine } from "./engine.js";
import { runLaunch } from "./launch.js";
import { panelFile, panelVersionOf, paths, SERVER_NAME, SERVER_VERSION, serverSpec } from "./paths.js";
import { BAD, DOT, OK } from "./term.js";

const PANEL_NAME = basename(panelFile);

interface AEInstall {
  name: string;
  panelsDir: string;
}

/** Every After Effects install on this machine, including versions newer than this tool. */
export function findAEInstalls(): AEInstall[] {
  const out: AEInstall[] = [];
  const add = (base: string, sub: string[]) => {
    if (!existsSync(base)) return;
    for (const d of readdirSync(base)) {
      if (!/^Adobe After Effects/i.test(d)) continue;
      const scripts = join(base, d, ...sub);
      if (existsSync(join(base, d))) out.push({ name: d, panelsDir: join(scripts, "ScriptUI Panels") });
    }
  };
  if (process.platform === "darwin") add("/Applications", ["Scripts"]);
  else if (process.platform === "win32") {
    for (const pf of [process.env["ProgramFiles"], process.env["ProgramW6432"]].filter(Boolean) as string[]) add(join(pf, "Adobe"), ["Support Files", "Scripts"]);
  }
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.panelsDir) ? false : (seen.add(i.panelsDir), true)));
}

function installedPanelVersion(dir: string): string | null {
  const f = join(dir, PANEL_NAME);
  return existsSync(f) ? panelVersionOf(readFileSync(f, "utf8")) : null;
}

export function clientConfig(): string {
  const { command, args } = serverSpec();
  return [
    "Claude Code (all folders):",
    `  ae-mcp link      # or: claude mcp add --scope user ${SERVER_NAME} -- "${command}" "${args[0]}"`,
    `  ae-mcp claude    # start Claude Code here with After Effects connected`,
    "",
    "Claude Desktop (Settings > Developer > Edit Config, claude_desktop_config.json):",
    JSON.stringify({ mcpServers: { [SERVER_NAME]: { command, args } } }, null, 2)
      .split("\n")
      .map((l) => "  " + l)
      .join("\n"),
    "",
    `Other MCP clients: stdio server, command above. Ready-made config: ${paths.mcpConfig}`,
    "Optional env vars: AEMCP_DISABLE=scripting,render (hide tool groups), AEMCP_READONLY=1 (inspection tools only),",
    "AEMCP_PROJECT_CONTEXT=0 (don't create .claude folders next to projects).",
  ].join("\n");
}

function cmdInstall(args: string[]) {
  const bundled = panelVersionOf(readFileSync(panelFile, "utf8"));
  const dirFlag = args.indexOf("--dir");
  const targets: AEInstall[] = dirFlag >= 0 && args[dirFlag + 1] ? [{ name: "custom", panelsDir: args[dirFlag + 1] }] : findAEInstalls();
  writeInstallInfo();
  getEngine();
  console.log(`ae-mcp ${SERVER_VERSION} - installing the AE MCP Bridge panel (v${bundled})\n`);
  if (!targets.length) {
    console.log("No After Effects installation found. Use --dir \"<After Effects>/Scripts/ScriptUI Panels\".");
  }
  const denied: AEInstall[] = [];
  for (const t of targets) {
    const current = installedPanelVersion(t.panelsDir);
    try {
      mkdirSync(t.panelsDir, { recursive: true });
      copyFileSync(panelFile, join(t.panelsDir, PANEL_NAME));
      console.log(`  ${OK} ${t.name}${current ? (current === bundled ? " (reinstalled)" : ` (updated from v${current}; close and reopen the panel)`) : ""}`);
    } catch (e: any) {
      if (e?.code === "EACCES" || e?.code === "EPERM") {
        denied.push(t);
        console.log(`  ${BAD} ${t.name}: permission denied${current ? ` (installed: v${current})` : ""}`);
      } else {
        console.log(`  ${BAD} ${t.name}: ${e?.message ?? e}`);
      }
    }
  }
  if (denied.length) {
    console.log("\nThe After Effects folder needs administrator rights. Either:");
    if (process.platform === "darwin") {
      for (const t of denied) console.log(`  sudo cp "${panelFile}" "${t.panelsDir}/"`);
    } else {
      console.log("  re-run this command in a terminal opened with 'Run as administrator'");
    }
    console.log(`or, inside After Effects: File > Scripts > Install ScriptUI Panel... and pick\n  ${panelFile}`);
  }
}

const NEXT_STEPS = [
  "  1. In After Effects: Preferences > Scripting & Expressions > enable 'Allow Scripts to Write Files and Access Network'.",
  "  2. Restart After Effects, then open Window > AE MCP Bridge.jsx (dock it anywhere).",
  "  3. Click Launch in the panel (or run `ae-mcp claude` in a terminal) to start Claude with After Effects connected.",
];

function scriptingPrefStatus(): string {
  const base = process.platform === "darwin" ? join(homedir(), "Library", "Preferences", "Adobe", "After Effects") : join(process.env.APPDATA ?? "", "Adobe", "After Effects");
  if (!existsSync(base)) return "unknown (no preferences folder found)";
  const versions = readdirSync(base).filter((d) => /^\d+(\.\d+)?$/.test(d)).sort((a, b) => parseFloat(b) - parseFloat(a));
  for (const v of versions) {
    for (const f of readdirSync(join(base, v)).filter((f) => f.endsWith(".txt"))) {
      const txt = readFileSync(join(base, v, f), "latin1");
      const m = txt.match(/"Pref_SCRIPTING_FILE_NETWORK_SECURITY"\s*=\s*"?(\d)/);
      if (m) return m[1] === "1" ? `enabled (AE ${v})` : `DISABLED (AE ${v}) - enable it in Preferences > Scripting & Expressions`;
    }
  }
  return "unknown (not set yet; enable it in Preferences > Scripting & Expressions)";
}

type Line = (ok: boolean | null, label: string, detail: string) => void;
const line: Line = (ok, label, detail) => console.log(`  ${ok === null ? DOT : ok ? OK : BAD} ${label}: ${detail}`);

function claudeLines() {
  const st = claudeStatus();
  line(!!st.bin, "Claude Code", st.bin ?? "not found (npm install -g @anthropic-ai/claude-code)");
  if (!st.bin) return;
  if (!st.user) line(false, "Linked", "not registered for all folders - run `ae-mcp link`");
  else if (!st.user.nodeExists) line(false, "Linked", `user scope, but its Node (${st.user.entry.command}) no longer exists - run \`ae-mcp link\``);
  else if (!st.user.current) line(null, "Linked", `user scope, pointing to another build (${st.user.entry.args?.[0]}) - run \`ae-mcp link\` to use this one`);
  else line(true, "Linked", "user scope (every folder)");
  const dupes = st.locals.filter((l) => l.aeMcp).length;
  if (dupes) line(null, "Per-folder duplicates", `${dupes} - \`ae-mcp link\` removes them`);
}

function cmdDoctor() {
  const bundled = panelVersionOf(readFileSync(panelFile, "utf8"));
  const engine = getEngine();
  const conn = connection();
  console.log(`ae-mcp ${SERVER_VERSION} doctor\n`);
  line(true, "Node", process.version);
  line(true, "Bridge folder", paths.bridge);
  line(true, "Engine", `${engine.version} (hot-loaded by the panel)`);
  const onPath = resolveBin("ae-mcp");
  line(onPath ? true : null, "ae-mcp command", onPath ?? "not on PATH (optional: run `npm link` in the ae-mcp folder)");
  const installs = findAEInstalls();
  if (!installs.length) line(false, "After Effects", "no installation found");
  for (const i of installs) {
    const v = installedPanelVersion(i.panelsDir);
    line(v === bundled, i.name, v ? (v === bundled ? `panel v${v}` : `panel v${v} (bundled v${bundled}: run \`ae-mcp install\`)`) : "panel not installed (run `ae-mcp install`)");
  }
  const pref = scriptingPrefStatus();
  line(pref.startsWith("enabled") ? true : pref.startsWith("DISABLED") ? false : null, "Scripting file/network access", pref);
  line(conn.state === "connected" || conn.state === "busy", "Bridge", `${conn.state} - ${conn.message}${conn.fix ? `\n      fix: ${conn.fix}` : ""}`);
  if (conn.panel) line(null, "Panel", `v${conn.panel.panelVersion} in AE ${conn.panel.aeVersion}, project "${conn.panel.project}", ${conn.panel.processed} commands handled`);
  claudeLines();
}

function cmdSetup(args: string[]) {
  cmdInstall(args);
  console.log("");
  linkClaude({ dryRun: args.includes("--dry-run") });
  if (!resolveBin("ae-mcp")) console.log("\nTip: run `npm link` in this folder to get the `ae-mcp` command everywhere (e.g. `ae-mcp claude`).");
  console.log("\nNext:");
  console.log(NEXT_STEPS.join("\n"));
}

function cmdLink(args: string[], unlink: boolean) {
  const target = args.find((a) => !a.startsWith("-")) ?? "claude";
  if (target !== "claude" && target !== "all") {
    console.error(`Unknown client "${target}". Supported: claude. For other clients see \`ae-mcp config\`.`);
    process.exitCode = 2;
    return;
  }
  writeInstallInfo();
  const ok = unlink ? unlinkClaude({ dryRun: args.includes("--dry-run") }) : linkClaude({ dryRun: args.includes("--dry-run") });
  if (!ok) process.exitCode = 1;
}

/** Shown when someone runs `ae-mcp` by hand: the bare command is the stdio server and would just wait. */
function interactiveHint() {
  const conn = connection();
  const st = claudeStatus();
  console.log(`ae-mcp ${SERVER_VERSION} - MCP server for Adobe After Effects\n`);
  line(conn.state === "connected" || conn.state === "busy", "After Effects", `${conn.message}${conn.fix ? ` ${conn.fix}` : ""}`);
  line(!!st.user, "Claude Code", st.bin ? (st.user ? "linked for all folders" : "not linked yet - run `ae-mcp link`") : "not installed");
  console.log(`
This command is the MCP server that clients start in the background; it doesn't do anything on its own.
  ae-mcp claude     start Claude Code here with After Effects connected
  ae-mcp help       all commands
  ae-mcp serve      run the server in this terminal anyway (stdio)`);
}

export const HELP = `ae-mcp ${SERVER_VERSION} - MCP server for Adobe After Effects

Usage:
  ae-mcp setup         install the panel + register with Claude Code (one-time setup)
  ae-mcp claude [...]  start Claude Code in this folder with After Effects connected
                       (arguments after it go to claude, e.g. ae-mcp claude --continue)
  ae-mcp launch <claude|custom> [--cwd DIR] [--aep FILE] [--new-window] [--dry-run] [-- args]
                       start an assistant; --new-window opens a terminal window (used by the panel)
  ae-mcp link          register the server with Claude Code for every folder (user scope) and
                       remove per-folder duplicates;  ae-mcp unlink  removes it
  ae-mcp install       install/update the AE MCP Bridge panel in every After Effects version found
                       (--dir <ScriptUI Panels folder> to target a specific one)
  ae-mcp doctor        diagnose the installation, the live connection and the Claude Code link
  ae-mcp config        print client configuration snippets
  ae-mcp serve         run the MCP server over stdio (what MCP clients launch; also the default)

Settings for launching (optional): ${paths.config}
  {"terminal": "iTerm", "customCommand": "my-agent --mcp-config {mcpConfig}", "workingDir": "~/Motion",
   "projectContext": true}`;

/** Handles CLI subcommands. Returns false when the process should run the MCP server. */
export async function runCli(argv: string[]): Promise<boolean> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case undefined:
      if (process.stdin.isTTY && process.stdout.isTTY) {
        interactiveHint();
        return true;
      }
      return false;
    case "serve":
      return false;
    case "setup":
      cmdSetup(rest);
      return true;
    case "install":
      cmdInstall(rest);
      console.log("\nNext:");
      console.log(NEXT_STEPS.join("\n"));
      return true;
    case "link":
    case "unlink":
      cmdLink(rest, cmd === "unlink");
      return true;
    case "launch":
      process.exitCode = await runLaunch(rest);
      return true;
    case "claude":
      process.exitCode = await runLaunch(["claude", ...(rest.length ? ["--", ...rest] : [])]);
      return true;
    case "doctor":
      cmdDoctor();
      return true;
    case "config":
      console.log(clientConfig());
      return true;
    case "--version":
    case "-v":
      console.log(SERVER_VERSION);
      return true;
    case "--help":
    case "-h":
    case "help":
      console.log(HELP);
      return true;
    default:
      console.error(`Unknown command "${cmd}".\n\n${HELP}`);
      process.exitCode = 2;
      return true;
  }
}
