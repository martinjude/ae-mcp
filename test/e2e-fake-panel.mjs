// End-to-end test of the MCP server + file bridge, with a fake panel standing in for After Effects.
// Runs in an isolated AEMCP_HOME, so it never touches a real After Effects session.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "aemcp-test-"));
const bridge = join(home, "bridge");
let failures = 0;
const check = (cond, label) => { if (cond) console.log(`  ✓ ${label}`); else { failures++; console.error(`  ✗ ${label}`); } };
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

/* ---------------- fake panel ---------------- */
const seen = [];
let panelTimer = null;
function writeJson(file, obj) { writeFileSync(file + ".tmp", JSON.stringify(obj)); renameSync(file + ".tmp", file); }
function startFakePanel() {
  for (const d of ["requests", "responses", "servers", "engine"]) mkdirSync(join(bridge, d), { recursive: true });
  const beat = () => writeJson(join(bridge, "panel.json"), { protocol: 1, panelVersion: "0.1.0", aeVersion: "26.5x12", language: "fr_FR", engineVersion: null, running: true, time: Date.now(), startedAt: Date.now(), processed: seen.length, errors: 0, busy: null, project: "Test.aep" });
  beat();
  panelTimer = setInterval(() => {
    beat();
    for (const f of readdirSync(join(bridge, "requests")).filter((f) => f.endsWith(".json")).sort()) {
      const id = f.replace(/\.json$/, "");
      const work = join(bridge, "requests", id + ".work");
      renameSync(join(bridge, "requests", f), work);
      const req = JSON.parse(readFileSync(work, "utf8"));
      unlinkSync(work);
      seen.push(req);
      let resp;
      if (!existsSync(join(bridge, "engine", req.engineVersion + ".jsx"))) resp = { ok: false, error: { code: "ENGINE_MISSING", message: "no engine file" } };
      else if (req.command === "status") resp = { ok: true, result: { aeVersion: "26.5x12", language: "fr_FR", project: { name: "Test.aep" }, compositions: ["Main"] } };
      else if (req.command === "get_layer") resp = { ok: false, error: { code: "LAYER_NOT_FOUND", message: "No layer 'Titel' in composition 'Main'.", hint: "Did you mean: Title? Layers: 1: Title | 2: BG" } };
      else if (req.command === "capture_frame") {
        const png = new PNG({ width: 400, height: 200 });
        for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 255; png.data[i + 3] = (i / 4) % 400 < 200 ? 255 : 0; }
        writeFileSync(req.args.output_path, PNG.sync.write(png));
        resp = { ok: true, result: { path: req.args.output_path, comp: "Main", time: 1, width: 400, height: 200, bgColor: [0, 0, 1] } };
      } else resp = { ok: true, result: { echo: req.command, args: req.args, warnings: req.command === "set_expression" ? ["The expression has an error: x is not defined"] : undefined } };
      writeJson(join(bridge, "responses", id + ".json"), { id, ...resp, durationMs: 1 });
    }
  }, 40);
}

/* ---------------- client ---------------- */
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], env: { ...process.env, AEMCP_HOME: home }, stderr: "inherit" });
const client = new Client({ name: "e2e-test", version: "1.0.0" });

try {
  await client.connect(transport);
  console.log("MCP server");
  check(/After Effects/.test(client.getInstructions() ?? ""), "sends instructions");
  const { tools } = await client.listTools();
  check(tools.length >= 35, `lists ${tools.length} tools`);
  const kf = tools.find((t) => t.name === "set_keyframes");
  check(kf && kf.inputSchema.properties.keyframes && kf.inputSchema.required.includes("property"), "set_keyframes schema has keyframes + required property");
  const resources = await client.listResources();
  check(resources.resources.some((r) => r.uri === "ae-mcp://guide"), "exposes the guide resource");

  console.log("\nWithout After Effects");
  let r = await client.callTool({ name: "ae_status", arguments: {} });
  check(!r.isError && /"connected": false/.test(text(r)) && /AE MCP Bridge/.test(text(r)), "ae_status explains how to connect");
  const t0 = Date.now();
  r = await client.callTool({ name: "get_composition", arguments: {} });
  check(r.isError && /NOT_CONNECTED/.test(text(r)) && Date.now() - t0 < 1000, "tools fail fast with NOT_CONNECTED");

  console.log("\nWith the (fake) bridge panel");
  startFakePanel();
  await new Promise((res) => setTimeout(res, 200));
  r = await client.callTool({ name: "ae_status", arguments: {} });
  check(!r.isError && /"connected": true/.test(text(r)) && /localized/.test(text(r)), "ae_status connected, notes localized AE");
  const presence = readdirSync(join(bridge, "servers")).map((f) => JSON.parse(readFileSync(join(bridge, "servers", f), "utf8")));
  check(presence.some((p) => p.client === "e2e-test"), "server advertises the MCP client name to the panel");

  r = await client.callTool({ name: "create_composition", arguments: { name: "Main", width: "1080", height: 1920, duration: "5", open: "true" } });
  const created = seen.find((q) => q.command === "create_composition");
  check(!r.isError && created && created.args.width === 1080 && created.args.open === true && created.args.duration === "5", "lenient args: numeric strings and 'true' are coerced");
  check(created && !("bg_color" in created.args), "undefined args are not sent");

  r = await client.callTool({ name: "set_keyframes", arguments: { layer: "Title", property: "Position", keyframes: '[{"time":0,"value":[0,540]},{"time":1,"value":[960,540],"easing":"easy ease"}]' } });
  const kfReq = seen.find((q) => q.command === "set_keyframes");
  check(!r.isError && Array.isArray(kfReq?.args.keyframes) && kfReq.args.keyframes[1].easing === "ease", "keyframes given as a JSON string, easing alias normalized");

  r = await client.callTool({ name: "set_expression", arguments: { layer: 1, property: "Rotation", expression: "x * 2" } });
  check(!r.isError && text(r).startsWith("WARNING: The expression has an error"), "engine warnings are surfaced first");

  r = await client.callTool({ name: "get_layer", arguments: { layer: "Titel" } });
  check(r.isError && /LAYER_NOT_FOUND/.test(text(r)) && /Did you mean: Title/.test(text(r)), "engine errors keep code + hint");

  r = await client.callTool({ name: "capture_frame", arguments: { time: 1, max_size: 200 } });
  const img = r.content.find((c) => c.type === "image");
  const decoded = img && PNG.sync.read(Buffer.from(img.data, "base64"));
  check(!r.isError && decoded && decoded.width === 200 && decoded.height === 100, "capture_frame returns a downscaled image");
  check(decoded && decoded.data[(50 * 200 + 150) * 4 + 2] === 255 && decoded.data[(50 * 200 + 150) * 4 + 3] === 255, "transparent areas are flattened onto the comp background");
  check(readdirSync(join(bridge, "captures")).length === 0, "capture files are cleaned up");

  r = await client.callTool({ name: "set_layer", arguments: { layer: "Title", scale: "50" } });
  const sl = seen.find((q) => q.command === "set_layer");
  check(!r.isError && sl?.args.scale === 50, "uniform scale given as a string becomes a number");

  check(seen.every((q) => q.protocol === 1 && /^[0-9a-f]{12}$/.test(q.engineVersion)), "every request names protocol + engine version");
  check(readdirSync(join(bridge, "requests")).length === 0 && readdirSync(join(bridge, "responses")).length === 0, "request/response files are cleaned up");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  clearInterval(panelTimer);
  await client.close().catch(() => {});
  rmSync(home, { recursive: true, force: true });
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("\nAll end-to-end checks passed.");
