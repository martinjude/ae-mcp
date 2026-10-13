// Prints a few generated tool schemas (debug helper).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "aemcp-peek-"));
const c = new Client({ name: "peek", version: "1" });
await c.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], env: { ...process.env, AEMCP_HOME: home } }));
const { tools } = await c.listTools();
const names = process.argv.slice(2);
for (const t of tools.filter((t) => !names.length || names.includes(t.name))) console.log(t.name, JSON.stringify(t.inputSchema, null, 1));
console.log("tools:", tools.length, "| total schema chars:", JSON.stringify(tools).length);
await c.close();
rmSync(home, { recursive: true, force: true });
