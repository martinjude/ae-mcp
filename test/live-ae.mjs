// Live test against a running After Effects with the AE MCP Bridge panel open.
// Works in a throwaway composition "__AEMCP_TEST__" (and folder) and removes it at the end.
// Usage: node test/live-ae.mjs [--keep] [--frame out.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const keep = process.argv.includes("--keep");
const frameIdx = process.argv.indexOf("--frame");
const COMP = "__AEMCP_TEST__";
const client = new Client({ name: "live-test", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, "dist", "index.js")], stderr: "inherit" }));

let failures = 0;
const txt = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
async function step(name, args, expect = () => true, { expectError = false } = {}) {
  const r = await client.callTool({ name, arguments: args });
  const t = txt(r);
  let data = null;
  try { data = JSON.parse(t.replace(/^(WARNING:.*\n)+\n/, "")); } catch { /* error text or image */ }
  let good = false;
  try { good = expectError ? r.isError && expect(t) : !r.isError && expect(data, t, r); } catch { good = false; }
  if (!good) failures++;
  console.log(`${good ? "✓" : "✗"} ${name} ${JSON.stringify(args).slice(0, 90)}`);
  if (!good || process.env.VERBOSE) console.log("   " + t.slice(0, 900).replace(/\n/g, "\n   "));
  return { r, data, t };
}

try {
  await step("ae_status", {}, (d) => d.connected === true);
  await step("create_composition", { name: COMP, width: 1280, height: 720, duration: 4, frame_rate: 25, bg_color: "#101820", folder: "__AEMCP_TEST_FOLDER__" }, (d) => d.created.width === 1280);
  await step("add_solid_layer", { comp: COMP, name: "BG Grad", color: "#203040" }, (d) => d.layer.type === "solid");
  await step("apply_effect", { comp: COMP, layer: "BG Grad", effect: "Gradient Ramp" }, (d) => d.effect.params.length > 3);
  await step("add_text_layer", { comp: COMP, name: "Title", text: "Hello\nAE MCP", font_size: 90, color: "white", font: "Arial", tracking: 20 }, (d) => d.layer.type === "text");
  await step("add_shape_layer", { comp: COMP, shape: "ellipse", size: [200, 200], fill_color: "#FF5500", stroke_color: "white", position: [1000, 360], name: "Dot" }, (d) => d.layer.type === "shape");
  await step("add_shape_layer", { comp: COMP, shape: "star", points: 5, size: [160, 160], fill_color: "gold", position: [250, 360], name: "Star" });
  await step("add_shape_layer", { comp: COMP, shape: "path", path_points: [[-300, 0], [300, 0]], closed: false, fill_color: "none", stroke_color: "white", stroke_width: 6, trim_paths: true, position: [640, 600], name: "Line" });
  await step("add_null_layer", { comp: COMP, name: "Ctrl" });
  await step("add_adjustment_layer", { comp: COMP, name: "Adjust" });
  await step("add_camera_layer", { comp: COMP, name: "Cam" });
  await step("add_light_layer", { comp: COMP, name: "Key", light_type: "spot", intensity: 80 });
  await step("get_composition", { comp: COMP }, (d) => d.layers.length === 9);
  await step("get_layer", { comp: COMP, layer: "Dot" }, (d) => Array.isArray(d.transform.position));
  await step("get_properties", { comp: COMP, layer: "Dot", search: "color" }, (d) => d.properties.length >= 2);
  await step("set_property", { comp: COMP, layer: "Dot", property: "Fill Color", value: "#00AAFF" }, (d) => d.property.value[2] === 1);
  await step("set_property", { comp: COMP, layer: "BG Grad", property: "Effects/Gradient Ramp/#1", value: [640, 0] });
  await step("set_layer", { comp: COMP, layer: "Dot", parent: "Ctrl", opacity: 80, scale: 120, blend_mode: "screen", label: "red" }, (d) => d.changed.includes("parent"));
  await step("set_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", keyframes: [{ time: 0, value: [540, 360] }, { time: 2, value: [740, 360], easing: "ease" }] }, (d) => d.numKeys === 2);
  await step("set_keyframes", { comp: COMP, layer: "Line", property: "Trim End", keyframes: [{ time: 0, value: 0 }, { time: 1, value: 100 }], easing: "ease_out" }, (d) => d.numKeys === 2);
  await step("quick_animate", { comp: COMP, layer: "Title", animation: "pop_in" });
  await step("quick_animate", { comp: COMP, layer: "Star", animation: "spin", turns: 1 });
  await step("quick_animate", { comp: COMP, layer: "Star", animation: "slide_in", direction: "left", duration: 0.8 });
  await step("quick_animate", { comp: COMP, layer: "Title", animation: "fade_out" });
  await step("quick_animate", { comp: COMP, layer: "Title", animation: "typewriter", start_time: 0.2, duration: 1 });
  await step("quick_animate", { comp: COMP, layer: "Ctrl", animation: "wiggle", property: "Rotation", frequency: 1, amount: 5 });
  await step("set_expression", { comp: COMP, layer: "Star", property: "Opacity", expression: "50 + 50 * Math.sin(time * 4)" }, (d) => !d.expressionError);
  await step("set_expression", { comp: COMP, layer: "Star", property: "Opacity", expression: "thisIsNotDefined * 2" }, (d, t) => !!d.expressionError && /WARNING/.test(t));
  await step("set_expression", { comp: COMP, layer: "Star", property: "Opacity", expression: "" });
  await step("update_text", { comp: COMP, layer: "Title", text: "Updated title", color: [1, 0.8, 0.2] }, (d) => /Updated/.test(d.textDocument.text));
  await step("add_mask", { comp: COMP, layer: "BG Grad", shape: "ellipse", feather: 80, mode: "add" }, (d) => d.mask.mode === "add");
  await step("add_marker", { comp: COMP, time: 1, comment: "Beat" }, (d) => d.markers.length === 1);
  await step("add_marker", { comp: COMP, layer: "Dot", time: "12f", comment: "Hit" }, (d) => Math.abs(d.time - 0.48) < 0.01);
  await step("manage_effect", { comp: COMP, layer: "BG Grad", effect: 1, operation: "disable" }, (d) => d.effect.enabled === false);
  await step("layer_operation", { comp: COMP, layers: "Dot", operation: "duplicate", new_name: "Dot copy" }, (d) => d.created.length === 1);
  await step("layer_operation", { comp: COMP, layers: ["Dot copy"], operation: "move_to_bottom" });
  await step("layer_operation", { comp: COMP, layers: "Dot copy", operation: "delete" }, (d) => d.deleted[0] === "Dot copy");
  await step("precompose_layers", { comp: COMP, layers: ["Star"], name: "__AEMCP_TEST_PRE__" }, (d) => d.precomp.name === "__AEMCP_TEST_PRE__");
  await step("set_layer", { comp: COMP, layer: "Line", track_matte: { layer: "Adjust", type: "alpha" } }, (t) => /can't be used as a track matte/.test(t), { expectError: true });
  await step("set_layer", { comp: COMP, layer: "Line", track_matte: { layer: "Title", type: "alpha" } }, (d) => d.layer.trackMatte === "alpha");
  await step("set_layer", { comp: COMP, layer: "Line", track_matte: "none" });
  await step("list_effects", { search: "blur", limit: 5 }, (d) => d.effects.length > 0);
  await step("list_fonts", { search: "arial", limit: 3 }, (d) => d.families.length > 0);
  await step("get_project", { search: "__AEMCP" }, (d) => d.items.length >= 2);
  await step("set_composition", { comp: COMP, current_time: 1.2 });
  const cap = await step("capture_frame", { comp: COMP, time: 1.2, max_size: 800 }, (_d, _t, r) => r.content.some((c) => c.type === "image"));
  if (frameIdx > 0) {
    const img = cap.r.content.find((c) => c.type === "image");
    if (img) writeFileSync(process.argv[frameIdx + 1], Buffer.from(img.data, "base64"));
  }
  await step("run_extendscript", { code: "var c = aemcp.findComp('" + COMP + "'); return { n: c.numLayers, first: c.layer(1) };" }, (d) => d.result.n >= 8);
  await step("render_composition", { comp: COMP, list_templates: true }, (d) => d.outputModuleTemplates.length > 0);
  // error handling
  await step("get_layer", { comp: COMP, layer: "Dott" }, (t) => /LAYER_NOT_FOUND/.test(t) && /Dot/.test(t), { expectError: true });
  await step("set_property", { comp: COMP, layer: "Dot", property: "Nonexistent Thing", value: 1 }, (t) => /PROPERTY_NOT_FOUND/.test(t), { expectError: true });
  await step("apply_effect", { comp: COMP, layer: "Dot", effect: "Gausian Blurr" }, (t) => /EFFECT_NOT_FOUND|Close matches/.test(t), { expectError: true });
  await step("set_layer", { comp: COMP, layer: "Ctrl", position: [0, 0] }, (t) => /HAS_KEYFRAMES/.test(t), { expectError: true });
  await step("undo", {}, (d) => d.undone === 1);
} finally {
  if (!keep) {
    await step("manage_project_item", { operation: "delete", item: "__AEMCP_TEST_FOLDER__" });
    const left = await client.callTool({ name: "get_project", arguments: { search: "__AEMCP" } });
    for (const it of JSON.parse(txt(left)).items) await step("manage_project_item", { operation: "delete", item: `id:${it.id}` });
  }
  await client.close();
}
console.log(failures ? `\n${failures} step(s) failed` : "\nAll live steps passed.");
process.exit(failures ? 1 : 0);
