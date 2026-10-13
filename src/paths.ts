import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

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
};

/** Package root (one level above dist/ or src/). */
export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const jsxLibDir = join(packageRoot, "jsx", "lib");
export const panelFile = join(packageRoot, "jsx", "panel", "AE MCP Bridge.jsx");

export const SERVER_VERSION: string = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version;
export const PROTOCOL = 1;

/** Version string baked into the panel file, e.g. "0.1.0". */
export function panelVersionOf(source: string): string | null {
  const m = source.match(/PANEL_VERSION\s*=\s*"([^"]+)"/);
  return m ? m[1] : null;
}
