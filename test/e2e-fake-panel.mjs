// End-to-end test of the MCP server + file bridge, with a fake panel standing in for After Effects.
// Runs in an isolated AEMCP_HOME, so it never touches a real After Effects session.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "aemcp-test-"));
const bridge = join(home, "bridge");
const projDir = join(home, "Client Job");
const aep = join(projDir, "Test.aep");
mkdirSync(projDir, { recursive: true });
let snapshotComps = [{ name: "Main", width: 1920, height: 1080, frameRate: 25, duration: 10, numLayers: 4, usedIn: 0 }];
const motionRefs = [{ comp: "Motion References", layers: [{ layer: "Click", animates: ["scale"], from: 0, to: 0.28, note: "UI button press" }] }];
const snapshot = () => ({ aeVersion: "26.5x12", language: "fr_FR", project: { name: "Test.aep", path: aep, bitsPerChannel: 8, expressionEngine: "javascript-1.0", numItems: 3 },
  comps: snapshotComps, numComps: snapshotComps.length, fonts: ["Inter-Bold"], colors: ["#FF5A1F", "#101820"], footage: { total: 1, kinds: { video: 1 } }, missing: [], renderQueue: [],
  motionReferences: motionRefs });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond, label) => { if (cond) console.log(`  ✓ ${label}`); else { failures++; console.error(`  ✗ ${label}`); } };
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

/* ---------------- fake panel ---------------- */
const seen = [];
const activitySeen = []; // what the server's presence file said while each request was being handled
let panelTimer = null;
let paused = false; // like After Effects after a save: the panel says running but its loop stopped
const reviveFlag = join(home, "revived.flag");
let revives = 0;
function writeJson(file, obj) { writeFileSync(file + ".tmp", JSON.stringify(obj)); renameSync(file + ".tmp", file); }
function startFakePanel() {
  for (const d of ["requests", "responses", "servers", "engine"]) mkdirSync(join(bridge, d), { recursive: true });
  const beat = () => writeJson(join(bridge, "panel.json"), { protocol: 1, panelVersion: "0.1.0", aeVersion: "26.5x12", language: "fr_FR", engineVersion: null, running: true, time: Date.now(), startedAt: Date.now(), processed: seen.length, errors: 0, busy: null, project: "Test.aep" });
  beat();
  panelTimer = setInterval(() => {
    if (paused) {
      if (!existsSync(reviveFlag)) return;
      unlinkSync(reviveFlag);
      paused = false;
      revives++;
    }
    beat();
    for (const f of readdirSync(join(bridge, "requests")).filter((f) => f.endsWith(".json")).sort()) {
      const id = f.replace(/\.json$/, "");
      const work = join(bridge, "requests", id + ".work");
      renameSync(join(bridge, "requests", f), work);
      const req = JSON.parse(readFileSync(work, "utf8"));
      unlinkSync(work);
      seen.push(req);
      for (const sf of readdirSync(join(bridge, "servers"))) {
        try { const pres = JSON.parse(readFileSync(join(bridge, "servers", sf), "utf8")); if (pres.activity) activitySeen.push(pres.activity); } catch { /* being written */ }
      }
      let resp;
      if (!existsSync(join(bridge, "engine", req.engineVersion + ".jsx"))) resp = { ok: false, error: { code: "ENGINE_MISSING", message: "no engine file" } };
      else if (req.command === "status") resp = { ok: true, result: { aeVersion: "26.5x12", language: "fr_FR", project: { name: "Test.aep", path: aep }, compositions: ["Main"], motionReferences: motionRefs } };
      else if (req.command === "project_snapshot") resp = { ok: true, result: snapshot() };
      else if (req.command === "batch") resp = { ok: true, result: { ran: req.args.operations.length, total: req.args.operations.length, failed: 0, results: req.args.operations.map((o, i) => ({ index: i + 1, tool: o.command, ok: true, result: { echo: o.args } })) } };
      else if (req.command === "capture_frames") {
        for (const f of req.args.output_paths) {
          const png = new PNG({ width: 400, height: 200 });
          for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 200; png.data[i + 3] = 255; }
          writeFileSync(f, PNG.sync.write(png));
        }
        resp = { ok: true, result: { comp: "Main", times: req.args.output_paths.map((_, i) => i), width: 400, height: 200, bgColor: [0, 0, 0] } };
      }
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
const reviveCmd = `"${process.execPath}" -e "require('fs').writeFileSync(process.argv[1], 'x')" "${reviveFlag}"`;
const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], env: { ...process.env, AEMCP_HOME: home, AEMCP_REVIVE_COMMAND: reviveCmd }, stderr: "inherit" });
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
  check(["batch", "get_selection", "text_animator", "edit_keyframes", "edit_shape", "layer_styles", "arrange_layers", "project_notes", "copy_animation"].every((n) => tools.some((t) => t.name === n)), "lists the new tools");
  const tool = (n) => tools.find((t) => t.name === n);
  check(tool("layer_operation").inputSchema.properties.operation.enum.includes("trim_to_visible") && tool("edit_keyframes").inputSchema.properties.snap_to_frames && tool("quick_animate").inputSchema.properties.trim_layer, "trim_to_visible, snap_to_frames and trim_layer are exposed");
  check(tool("copy_animation").inputSchema.required.includes("from_layer") && tool("copy_animation").inputSchema.properties.rest, "copy_animation needs from_layer and has rest/stagger options");
  const instr = client.getInstructions() ?? "";
  check(/frame grid/.test(instr) && /trim_to_visible/.test(instr) && /Motion References/.test(instr) && /keep working in After Effects/.test(instr), "instructions cover frames, trimming, motion references and working alongside the user");
  const { prompts } = await client.listPrompts();
  check(["review_composition", "animate_title", "lower_third", "explain_project", "motion_references"].every((n) => prompts.some((p) => p.name === n)), `lists ${prompts.length} prompts`);
  const mr = await client.getPrompt({ name: "motion_references", arguments: { motions: "Click, Swipe" } });
  check(/"Click", "Swipe"/.test(mr.messages[0].content.text) && /Don't animate them yourself/.test(mr.messages[0].content.text), "motion_references prompt lists the motions to prepare");
  const pr = await client.getPrompt({ name: "animate_title", arguments: { text: "Hello" } });
  check(/"Hello"/.test(pr.messages[0].content.text) && /text_animator/.test(pr.messages[0].content.text), "prompts render their arguments");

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
  const st0 = JSON.parse(text(r));
  check(st0.motionReferences?.comps?.[0]?.layers?.[0]?.layer === "Click" && /copy_animation/.test(st0.motionReferences.tip) && !st0.afterEffects.motionReferences, "ae_status surfaces motion references with a copy_animation tip");
  const presence = readdirSync(join(bridge, "servers")).map((f) => JSON.parse(readFileSync(join(bridge, "servers", f), "utf8")));
  check(presence.some((p) => p.client === "e2e-test"), "server advertises the MCP client name to the panel");

  r = await client.callTool({ name: "create_composition", arguments: { name: "Main", width: "1080", height: 1920, duration: "5", open: "true" } });
  const created = seen.find((q) => q.command === "create_composition");
  check(!r.isError && created && created.args.width === 1080 && created.args.open === true && created.args.duration === "5", "lenient args: numeric strings and 'true' are coerced");
  check(created && !("bg_color" in created.args), "undefined args are not sent");

  r = await client.callTool({ name: "set_keyframes", arguments: { layer: "Title", property: "Position", keyframes: '[{"time":0,"value":[0,540]},{"time":1,"value":[960,540],"easing":"easy ease"}]' } });
  const kfReq = seen.find((q) => q.command === "set_keyframes");
  check(!r.isError && Array.isArray(kfReq?.args.keyframes) && kfReq.args.keyframes[1].easing === "ease", "keyframes given as a JSON string, easing alias normalized");
  check(kfReq?.label === "Keyframing Title > Position (2 keys)" && kfReq?.kind === "edit", `requests carry a readable label for the panel ("${kfReq?.label}")`);
  check(activitySeen.some((a) => a.command === "set_keyframes" && /Keyframing Title/.test(a.label) && a.since > 0), "the server's presence file shows the command in flight");
  const pres = readdirSync(join(bridge, "servers")).map((f) => JSON.parse(readFileSync(join(bridge, "servers", f), "utf8"))).find((p) => p.client === "e2e-test");
  check(pres && pres.activity === null && pres.lastCall?.command === "set_keyframes" && pres.lastCall.ok === true && pres.calls >= 2, "after the call: no activity, lastCall recorded");

  r = await client.callTool({ name: "set_expression", arguments: { layer: 1, property: "Rotation", expression: "x * 2" } });
  check(!r.isError && text(r).startsWith("WARNING: The expression has an error"), "engine warnings are surfaced first");

  r = await client.callTool({ name: "get_layer", arguments: { layer: "Titel" } });
  check(r.isError && /LAYER_NOT_FOUND/.test(text(r)) && /Did you mean: Title/.test(text(r)), "engine errors keep code + hint");
  check(seen.find((q) => q.command === "get_layer")?.kind === "inspect", "inspection commands are labeled as such");
  const lastPres = readdirSync(join(bridge, "servers")).map((f) => JSON.parse(readFileSync(join(bridge, "servers", f), "utf8"))).find((p) => p.client === "e2e-test");
  check(lastPres?.lastCall?.ok === false && lastPres.lastCall.command === "get_layer", "a failed call is recorded as such");
  r = await client.callTool({ name: "copy_animation", arguments: { from_layer: "Click", layers: '["Button 1","Button 2"]', stagger: "2f", rest: "end" } });
  const ca = seen.find((q) => q.command === "copy_animation");
  check(!r.isError && Array.isArray(ca?.args.layers) && ca.args.stagger === "2f" && /Copying "Click" onto Button 1, Button 2/.test(ca.label), "copy_animation passes its arguments and is labeled");

  r = await client.callTool({ name: "capture_frame", arguments: { time: 1, max_size: 200 } });
  const img = r.content.find((c) => c.type === "image");
  const decoded = img && PNG.sync.read(Buffer.from(img.data, "base64"));
  check(!r.isError && decoded && decoded.width === 200 && decoded.height === 100, "capture_frame returns a downscaled image");
  check(decoded && decoded.data[(50 * 200 + 150) * 4 + 2] === 255 && decoded.data[(50 * 200 + 150) * 4 + 3] === 255, "transparent areas are flattened onto the comp background");
  check(readdirSync(join(bridge, "captures")).length === 0, "capture files are cleaned up");

  r = await client.callTool({ name: "set_layer", arguments: { layer: "Title", scale: "50" } });
  const sl = seen.find((q) => q.command === "set_layer");
  check(!r.isError && sl?.args.scale === 50, "uniform scale given as a string becomes a number");

  console.log("\nBatch, contact sheet");
  const before = seen.length;
  r = await client.callTool({ name: "batch", arguments: { operations: [{ tool: "add_text_layer", args: { text: "A" } }, { tool: "nope", args: {} }, { tool: "capture_frame", args: {} }, { tool: "add_solid_layer", args: { color: 12 } }] } });
  check(r.isError && /BAD_BATCH/.test(text(r)) && /"nope": unknown tool/.test(text(r)) && /can't run inside batch/.test(text(r)) && /#4 add_solid_layer/.test(text(r)) && seen.length === before, "invalid batch is rejected before anything runs");
  r = await client.callTool({ name: "batch", arguments: { operations: '[{"tool":"create_composition","args":{"width":"1280","open":"false"}},{"tool":"set_layer","args":{"layer":"Title","scale":"50","bogus":1}}]' } });
  const b = seen.find((q) => q.command === "batch");
  check(!r.isError && b && b.args.operations[0].command === "create_composition" && b.args.operations[0].args.width === 1280 && b.args.operations[0].args.open === false && b.args.operations[1].args.scale === 50, "batch coerces each operation with its tool's schema");
  check(/WARNING: #2 set_layer: ignored unknown argument\(s\) bogus/.test(text(r)), "batch reports unknown arguments");
  r = await client.callTool({ name: "capture_frame", arguments: { frames: 4 } });
  const sheet = r.content.find((c) => c.type === "image");
  const sd = sheet && PNG.sync.read(Buffer.from(sheet.data, "base64"));
  check(!r.isError && sd && sd.width === 806 && sd.height === 406 && /"cols":2/.test(text(r)), "capture_frame frames: 4 returns a 2x2 contact sheet");
  check(readdirSync(join(bridge, "captures")).length === 0, "contact sheet frames are cleaned up");

  console.log("\nProject context (.claude next to the .aep)");
  const md = join(projDir, ".claude", "CLAUDE.md");
  for (let i = 0; i < 40 && !existsSync(md); i++) await sleep(50); // ae_status refreshes it in the background
  check(existsSync(md) && /Main \| 1920x1080 \| 25 \| 10s/.test(readFileSync(md, "utf8")) && /Inter-Bold/.test(readFileSync(md, "utf8")), "ae_status creates .claude/CLAUDE.md with a snapshot");
  const settings = JSON.parse(readFileSync(join(projDir, ".claude", "settings.json"), "utf8"));
  check(settings.permissions.allow.includes("mcp__after-effects") && settings.permissions.ask.includes("mcp__after-effects__run_extendscript") && settings.permissions.ask.includes("mcp__after-effects__project_file"), "settings.json pre-approves the server, risky tools still ask");
  check(existsSync(join(projDir, ".claude", "skills", "after-effects", "SKILL.md")), "the cookbook is installed as a project skill");
  check(/\*\*Motion references\*\*/.test(readFileSync(md, "utf8")) && /Click \(scale, 0-0.28s: UI button press\)/.test(readFileSync(md, "utf8")), "the snapshot lists motion references");
  r = await client.callTool({ name: "project_notes", arguments: { operation: "add_note", text: "Titles use Inter Bold, white." } });
  check(!r.isError && /Titles use Inter Bold/.test(readFileSync(md, "utf8")), "project_notes add_note appends a note");
  snapshotComps = [...snapshotComps, { name: "Outro", width: 1080, height: 1920, frameRate: 30, duration: 5, numLayers: 2, usedIn: 0 }];
  r = await client.callTool({ name: "project_notes", arguments: { operation: "refresh" } });
  const after = readFileSync(md, "utf8");
  check(!r.isError && /Outro \| 1080x1920/.test(after) && /Titles use Inter Bold/.test(after) && after.split("ae-mcp:begin snapshot").length === 2, "refresh rewrites only the snapshot block and keeps notes");
  r = await client.callTool({ name: "ae_status", arguments: {} });
  check(/projectNotes/.test(text(r)) && /Inter Bold, white/.test(text(r)), "ae_status returns the project notes");

  console.log("\nBridge paused by After Effects (save / dialog)");
  paused = true;
  await sleep(4500); // heartbeat goes stale
  const t1 = Date.now();
  r = await client.callTool({ name: "get_composition", arguments: {} });
  check(!r.isError && revives >= 1 && Date.now() - t1 < 12000, `a tool call resumes the paused bridge and succeeds (${Date.now() - t1} ms)`);
  paused = true;
  await sleep(4500);
  for (let i = 0; i < 60 && paused; i++) await sleep(200); // no tool call: the server's background check revives it
  check(!paused && revives >= 2, "the server resumes a paused bridge in the background");
  check(existsSync(join(bridge, "revive.jsx")) && /AEMCP_revive/.test(readFileSync(join(bridge, "revive.jsx"), "utf8")), "the revive script is written to the bridge folder");

  console.log("\nBrief through MCP");
  r = await client.callTool({ name: "project_notes", arguments: { operation: "set_brief", brief: { rhythm: "Snappy, cuts on the beat", bpm: "120" } } });
  check(!r.isError && /Tempo: 120 BPM \(1 beat = 0.5 s/.test(readFileSync(md, "utf8")) && /Snappy, cuts on the beat/.test(readFileSync(md, "utf8")), "project_notes set_brief writes the brief with the tempo");
  r = await client.callTool({ name: "ae_status", arguments: {} });
  check(/projectBrief/.test(text(r)) && /Snappy/.test(text(r)), "ae_status returns the project brief");
  check(readFileSync(md, "utf8").indexOf("ae-mcp:begin brief") < readFileSync(md, "utf8").indexOf("ae-mcp:begin snapshot"), "the brief comes before the snapshot");

  check(seen.every((q) => q.protocol === 1 && /^[0-9a-f]{12}$/.test(q.engineVersion)), "every request names protocol + engine version");

  console.log("\nPanel robot (sprites)");
  const manifest = JSON.parse(readFileSync(join(bridge, "sprites", "manifest.json"), "utf8"));
  const states = ["idle", "sleep", "think", "look", "act", "alert", "oops", "happy", "off"];
  check(states.every((k) => manifest.states[k]?.frames.length && manifest.states[k].ms > 0), "the server writes a sprite manifest with every panel state");
  const frameFiles = [...new Set(Object.values(manifest.states).flatMap((st) => st.frames))];
  const decodedFrames = frameFiles.map((f) => PNG.sync.read(readFileSync(join(bridge, "sprites", f))));
  check(decodedFrames.every((d) => d.width === manifest.width && d.height === manifest.height && d.width === 60 && d.height === 48), `${frameFiles.length} frames are 60x48 PNGs`);
  check(readdirSync(join(bridge, "requests")).length === 0 && readdirSync(join(bridge, "responses")).length === 0, "request/response files are cleaned up");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  clearInterval(panelTimer);
  await client.close().catch(() => {});
}

/* ---------------- CLI (no After Effects needed) ---------------- */
console.log("\nCLI");
const cli = (...args) => spawnSync(process.execPath, [join(root, "dist", "index.js"), ...args], { encoding: "utf8", env: { ...process.env, AEMCP_HOME: home } });
mkdirSync(home, { recursive: true });
let out = cli("launch", "claude", "--new-window", "--dry-run", "--cwd", projDir);
check(out.status === 0 && out.stdout.includes(`cd '${projDir}'`) && /--allowedTools \S*mcp__after-effects__batch/.test(out.stdout) && !/run_extendscript/.test(out.stdout), "launch script cds into the project and pre-approves safe tools only");
check(/claude --version|BIN=|command -v claude/.test(out.stdout), "launch script checks that claude is installed");
out = cli("launch", "nope");
check(out.status === 2 && /Unknown assistant/.test(out.stderr), "launch rejects unknown assistants");
const pdir = join(home, "Perm Job");
mkdirSync(join(pdir, ".claude"), { recursive: true });
writeFileSync(join(pdir, "Perm Job.aep"), "");
writeFileSync(join(pdir, ".claude", "settings.json"), JSON.stringify({ model: "opus", permissions: { allow: ["Bash(ls:*)"], deny: ["mcp__after-effects__undo"] } }));
const settings2 = () => JSON.parse(readFileSync(join(pdir, ".claude", "settings.json"), "utf8"));
out = cli("permissions", "yolo", "--dir", pdir);
let st = settings2();
check(out.status === 0 && st.permissions.defaultMode === "bypassPermissions" && st.permissions.allow.includes("mcp__after-effects") && st.permissions.allow.includes("Bash(ls:*)") && st.model === "opus" && st.permissions.deny[0] === "mcp__after-effects__undo", "permissions yolo sets bypass and keeps the user's own settings");
check(/--permission-mode bypassPermissions/.test(cli("launch", "claude", "--new-window", "--dry-run", "--cwd", pdir).stdout), "launch in a YOLO project bypasses permissions");
out = cli("permissions", "ask", "--dir", pdir);
st = settings2();
check(out.status === 0 && !st.permissions.defaultMode && !(st.permissions.allow ?? []).includes("mcp__after-effects") && st.permissions.ask.includes("mcp__after-effects") && st.permissions.allow.includes("Bash(ls:*)"), "permissions ask removes the pre-approval");
check(!/--allowedTools|--permission-mode/.test(cli("launch", "claude", "--new-window", "--dry-run", "--cwd", pdir).stdout), "launch in an 'ask' project pre-approves nothing");
out = cli("permissions", "all", "--dir", pdir);
check(/run_extendscript/.test(cli("launch", "claude", "--new-window", "--dry-run", "--cwd", pdir).stdout) && !settings2().permissions.ask, "permissions all pre-approves every tool");
out = cli("permissions", "standard", "--dir", pdir);
check(/Permissions for Perm Job.aep: standard/.test(cli("permissions", "--dir", pdir).stdout) && settings2().permissions.ask.includes("mcp__after-effects__project_file"), "permissions standard; show reports the mode");
out = cli("permissions", "nope", "--dir", pdir);
check(out.status === 2 && /Unknown mode/.test(out.stderr), "unknown permission modes are rejected");
out = cli("permissions", "all", "--default");
check(out.status === 0 && JSON.parse(readFileSync(join(home, "config.json"), "utf8")).permissions === "all", "permissions --default sets the default for new projects");

out = cli("brief", "--dir", pdir, "--set", "style=Minimal, lots of air", "--set", "bpm=128");
const pmd = readFileSync(join(pdir, ".claude", "CLAUDE.md"), "utf8");
check(out.status === 0 && /### Style & look\nMinimal, lots of air/.test(pmd) && /Tempo: 128 BPM/.test(pmd), "brief --set writes sections and the tempo");
writeFileSync(join(pdir, ".claude", "CLAUDE.md"), pmd.replace("<!-- ae-mcp:end brief -->", "### Music\nUse the drop at 0:12\n<!-- ae-mcp:end brief -->"));
writeFileSync(join(home, "patch.json"), JSON.stringify({ audience: "Étudiants, ton chaleureux", style: "Épuré" }));
out = cli("brief", "--dir", pdir, "--set-file", join(home, "patch.json"));
out = cli("brief", "--dir", pdir, "--json");
const bj = JSON.parse(out.stdout);
check(bj.audience === "Étudiants, ton chaleureux" && bj.style === "Épuré" && bj.bpm === 128 && bj.extra?.Music === "Use the drop at 0:12" && /^[\x00-\x7f]*$/.test(out.stdout), "brief round-trips (accents escaped for the panel, extra sections kept)");
out = cli("brief", "--dir", pdir, "--set", "nope=1");
check(out.status === 1 && /unknown brief field/.test(out.stderr), "unknown brief fields are rejected");

console.log("\nActivity hooks (Claude Code sessions)");
const hook = (event, input) => spawnSync(process.execPath, [join(root, "dist", "hook.js"), event], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, AEMCP_HOME: home } });
const sess = () => JSON.parse(readFileSync(join(home, "bridge", "sessions", "s-1.json"), "utf8"));
let h = hook("SessionStart", { session_id: "s-1", cwd: projDir });
check(h.status === 0 && h.stdout === "" && sess().state === "idle", "SessionStart registers an idle session and prints nothing");
hook("UserPromptSubmit", { session_id: "s-1", cwd: projDir, prompt: "Animate the title" });
const w1 = sess();
check(w1.state === "working" && w1.turnStartedAt > 0, "UserPromptSubmit marks the session working");
hook("Notification", { session_id: "s-1", message: "Claude needs your permission to use run_extendscript", notification_type: "permission_prompt" });
check(sess().state === "waiting" && /permission/.test(sess().message) && sess().turnStartedAt === w1.turnStartedAt, "a permission request marks it waiting (same turn)");
hook("Stop", { session_id: "s-1" });
check(sess().state === "idle" && sess().finishedAt > 0, "Stop marks it idle and records when the turn finished");
hook("Notification", { session_id: "s-1", message: "Claude is waiting for your input", notification_type: "idle_prompt" });
check(sess().state === "idle", "the idle reminder doesn't count as waiting for approval");
h = hook("SessionEnd", { session_id: "s-1" });
check(h.status === 0 && !existsSync(join(home, "bridge", "sessions", "s-1.json")), "SessionEnd removes the session");
check(spawnSync(process.execPath, [join(root, "dist", "hook.js"), "Stop"], { input: "not json", encoding: "utf8", env: { ...process.env, AEMCP_HOME: home } }).status === 0, "a broken hook input never fails");
out = cli("launch", "claude", "--new-window", "--dry-run", "--cwd", projDir);
check(out.stdout.includes("--settings") && out.stdout.includes("claude-settings.json"), "launched Claude Code sessions load the activity hooks (--settings)");
const hs = (await import(join(root, "dist", "launch.js"))).hookSettings();
check(["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"].every((e) => /hook\.js" /.test(hs.hooks[e][0].hooks[0].command)), "hook settings cover the session lifecycle");

out = cli("help");
check(out.status === 0 && /ae-mcp link/.test(out.stdout) && /ae-mcp claude/.test(out.stdout), "help lists link and claude");
rmSync(home, { recursive: true, force: true });

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("\nAll end-to-end checks passed.");
