#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setClientName, startPresence } from "./bridge.js";
import { runCli } from "./cli.js";
import { getEngine } from "./engine.js";
import { GUIDE, INSTRUCTIONS } from "./guide.js";
import { SERVER_NAME, SERVER_VERSION } from "./paths.js";
import { registerPrompts } from "./prompts.js";
import { allTools } from "./tools/index.js";
import { registerTools } from "./tools/registry.js";

async function main() {
  if (await runCli(process.argv.slice(2))) return;

  const server = new McpServer({ name: SERVER_NAME, title: "Adobe After Effects", version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  const disabled = new Set((process.env.AEMCP_DISABLE ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const readOnlyOnly = /^(1|true|yes)$/i.test(process.env.AEMCP_READONLY ?? "");
  registerTools(server, allTools, { disabled, readOnlyOnly });
  registerPrompts(server);

  server.registerResource(
    "guide",
    "ae-mcp://guide",
    { title: "After Effects MCP cookbook", description: "Worked examples for common After Effects tasks with this server.", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }] }),
  );

  server.server.oninitialized = () => {
    const c = server.server.getClientVersion();
    if (c) setClientName(c.title ?? c.name);
  };

  getEngine();
  startPresence();
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
