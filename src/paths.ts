import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

/** Same location ExtendScript resolves as `Folder.userData + "/ae-mcp"`. */
export function appDataRoot(): string {
  if (process.env.AEMCP_HOME) return process.env.AEMCP_HOME;
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "ae-mcp");
  return join(homedir(), "Library", "Application Support", "ae-mcp");
}

export const paths = {
  root: appDataRoot(),
  bridge: join(appDataRoot(), "bridge"),
  requests: join(appDataRoot(), "bridge", "requests"),
  responses: join(appDataRoot(), "bridge", "responses"),
  servers: join(appDataRoot(), "bridge", "servers"),
  engine: join(appDataRoot(), "bridge", "engine"),
  captures: join(appDataRoot(), "bridge", "captures"),
  panelHeartbeat: join(appDataRoot(), "bridge", "panel.json"),
  installInfo: join(appDataRoot(), "install.json"),
  /** User settings for launching assistants (optional). */
  config: join(appDataRoot(), "config.json"),
  /** `{"mcpServers": {...}}` for `claude --mcp-config` and other clients. */
  mcpConfig: join(appDataRoot(), "mcp.json"),
  /** Generated terminal scripts used by `ae-mcp launch --new-window`. */
  launch: join(appDataRoot(), "launch"),
};

/** Package root (one level above dist/ or src/). */
export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const jsxLibDir = join(packageRoot, "jsx", "lib");
export const panelFile = join(packageRoot, "jsx", "panel", "AE MCP Bridge.jsx");
export const serverScript = join(packageRoot, "dist", "index.js");

export const SERVER_VERSION: string = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version;
export const PROTOCOL = 1;
/** Name the server is registered under in MCP clients (tool names become mcp__after-effects__*). */
export const SERVER_NAME = "after-effects";

/** How MCP clients start this server: absolute node + script, so it works without PATH. */
export function serverSpec(): { command: string; args: string[] } {
  return { command: process.execPath, args: [serverScript] };
}

/** Version string baked into the panel file, e.g. "0.1.0". */
export function panelVersionOf(source: string): string | null {
  const m = source.match(/PANEL_VERSION\s*=\s*"([^"]+)"/);
  return m ? m[1] : null;
}

export interface UserConfig {
  /** macOS app used for new terminal windows (default "Terminal"), e.g. "iTerm". */
  terminal?: string;
  /** Full command template for a new window; {script} is replaced by the script path. Overrides `terminal`. */
  terminalCommand?: string;
  /** Command for the "Custom command" assistant. Placeholders: {node} {server} {mcpConfig} {cwd}. */
  customCommand?: string;
  /** Folder to start assistants in when the After Effects project is not saved (default: home). */
  workingDir?: string;
  /** Create/refresh a .claude folder next to saved .aep projects (default true). */
  projectContext?: boolean;
  /** Claude Code permission mode for new and unsaved projects: ask | standard (default) | all | yolo. */
  permissions?: string;
}

export function readConfig(): UserConfig {
  try {
    const c = JSON.parse(readFileSync(paths.config, "utf8").replace(/^\uFEFF/, ""));
    return c && typeof c === "object" ? c : {};
  } catch {
    return {};
  }
}

export function writeConfig(patch: UserConfig) {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.config, JSON.stringify({ ...readConfig(), ...patch }, null, 2) + "\n", "utf8");
}
