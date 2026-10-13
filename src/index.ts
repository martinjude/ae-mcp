#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setClientName, startPresence } from "./bridge.js";
import { runCli } from "./cli.js";
import { getEngine } from "./engine.js";
import { GUIDE, INSTRUCTIONS } from "./guide.js";
import { SERVER_VERSION } from "./paths.js";
import { createTools } from "./tools/create.js";
import { animateTools, editTools } from "./tools/edit.js";
import { inspectTools } from "./tools/inspect.js";
import { projectTools } from "./tools/project.js";
import { registerTools } from "./tools/registry.js";

async function main() {
  if (runCli(process.argv.slice(2))) return;

  const server = new McpServer({ name: "after-effects", title: "Adobe After Effects", version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  const disabled = new Set((process.env.AEMCP_DISABLE ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const readOnlyOnly = /^(1|true|yes)$/i.test(process.env.AEMCP_READONLY ?? "");
  registerTools(server, [...inspectTools, ...createTools, ...editTools, ...animateTools, ...projectTools], { disabled, readOnlyOnly });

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
