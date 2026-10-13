import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { connection, writeInstallInfo } from "./bridge.js";
import { getEngine } from "./engine.js";
import { packageRoot, panelFile, panelVersionOf, paths, SERVER_VERSION } from "./paths.js";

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
  const node = process.execPath;
  const server = join(packageRoot, "dist", "index.js");
  return [
    "Claude Code:",
    `  claude mcp add after-effects -- "${node}" "${server}"`,
    "",
    "Claude Desktop (Settings > Developer > Edit Config, claude_desktop_config.json):",
    JSON.stringify({ mcpServers: { "after-effects": { command: node, args: [server] } } }, null, 2)
      .split("\n")
      .map((l) => "  " + l)
      .join("\n"),
    "",
    "Other MCP clients: stdio server, command above.",
    "Optional env vars: AEMCP_DISABLE=scripting,render (hide tool groups), AEMCP_READONLY=1 (inspection tools only).",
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
      console.log(`  ✓ ${t.name}${current ? (current === bundled ? " (reinstalled)" : ` (updated from v${current})`) : ""}`);
    } catch (e: any) {
      if (e?.code === "EACCES" || e?.code === "EPERM") {
        denied.push(t);
        console.log(`  ✗ ${t.name}: permission denied${current ? ` (installed: v${current})` : ""}`);
      } else {
        console.log(`  ✗ ${t.name}: ${e?.message ?? e}`);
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
  console.log("\nNext:");
  console.log("  1. In After Effects: Preferences > Scripting & Expressions > enable 'Allow Scripts to Write Files and Access Network'.");
  console.log("  2. Restart After Effects, then open Window > AE MCP Bridge.jsx (dock it anywhere).");
  console.log("  3. Register the server with your MCP client:\n");
  console.log(clientConfig().split("\n").map((l) => "     " + l).join("\n"));
}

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

function cmdDoctor() {
  const bundled = panelVersionOf(readFileSync(panelFile, "utf8"));
  const engine = getEngine();
  const conn = connection();
  const line = (ok: boolean | null, label: string, detail: string) => console.log(`  ${ok === null ? "•" : ok ? "✓" : "✗"} ${label}: ${detail}`);
  console.log(`ae-mcp ${SERVER_VERSION} doctor\n`);
  line(true, "Node", process.version);
  line(true, "Bridge folder", paths.bridge);
  line(true, "Engine", `${engine.version} (hot-loaded by the panel)`);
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
}

export function runCli(argv: string[]): boolean {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "install":
      cmdInstall(rest);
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
      console.log(`ae-mcp ${SERVER_VERSION} - MCP server for Adobe After Effects

Usage:
  ae-mcp            run the MCP server over stdio (what MCP clients launch)
  ae-mcp install    install/update the AE MCP Bridge panel in every After Effects version found
                    (--dir <ScriptUI Panels folder> to target a specific one)
  ae-mcp doctor     diagnose the installation and the live connection
  ae-mcp config     print client configuration snippets`);
      return true;
    default:
      return false;
  }
}
