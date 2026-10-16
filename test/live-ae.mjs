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
const check = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "✓" : "✗"} ${label}`); };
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

// Everything created during the run gets a higher item id; cleanup removes exactly those items.
let startMaxId = null;
try {
  await step("ae_status", {}, (d) => d.connected === true);
  startMaxId = (await step("run_extendscript", { code: "var m = 0; for (var i = 1; i <= app.project.numItems; i++) m = Math.max(m, app.project.item(i).id); return m;" }, (d) => typeof d.result === "number")).data?.result ?? null;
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
  // project snapshot (engine side): comp markers are timing landmarks
  await step("run_extendscript", { code: "var s = aemcp.commands.project_snapshot.fn({}); for (var i = 0; i < s.comps.length; i++) if (s.comps[i].name === '" + COMP + "') return s.comps[i]; return null;" }, (d) => d.result && d.result.markers && d.result.markers[0].comment === "Beat");
  // After Effects cancels the bridge loop when it saves or shows a dialog; the server must resume it.
  await step("run_extendscript", { code: "app.cancelTask($.global.AEMCP_BRIDGE.taskId); return 'loop stopped';" });
  await new Promise((r) => setTimeout(r, 5000));
  await step("get_composition", { comp: COMP }, (d) => d.name === COMP);
  // speed & feedback
  await step("get_selection", {}, (d) => d.activeComp === COMP && Array.isArray(d.selectedLayers));
  await step("batch", { operations: [{ tool: "add_text_layer", args: { comp: COMP, name: "Batch T", text: "Batch", font_size: 60 } }, { tool: "add_shape_layer", args: { comp: COMP, shape: "rectangle", name: "Batch R", size: [120, 60], fill_color: "#33AAFF" } }] }, (d) => d.ran === 2 && d.failed === 0);
  await step("batch", { operations: [{ tool: "set_layer", args: { comp: COMP, layer: "Batch R", opacity: 50 } }, { tool: "set_layer", args: { comp: COMP, layer: "Nope", opacity: 50 } }, { tool: "set_layer", args: { comp: COMP, layer: "Batch T", opacity: 50 } }] }, (d, t) => d.ran === 2 && d.failed === 1 && /stopped at the first error/.test(t));
  await step("capture_frame", { comp: COMP, frames: 4, max_size: 1024 }, (_d, t, r) => r.content.some((c) => c.type === "image") && /"cols":2/.test(t));
  // motion design
  await step("text_animator", { comp: COMP, layer: "Title", preset: "cascade_in", duration: 0.8 }, (d) => /Percent Offset/.test(d.animation.property) && d.changes.length === 2);
  await step("text_animator", { comp: COMP, layer: "Batch T", properties: { opacity: 0, blur: 10 }, based_on: "words", shape: "ramp_up", ease_high: 50, animate: { property: "offset", from: -100, to: 100 }, reverse: true }, (d) => d.animation.from === 100 && d.selector.based_on === "words");
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", bezier: "ease_out_expo" }, (d) => Math.abs(d.results[0].edited[0].easeOut.influence - 16) < 0.5);
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", shift: "12f" }, (d) => d.results[0].edited[0].time === 0.48 && d.results[0].edited[1].time === 2.48);
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", shift: 0.5 }, (d, t) => d.results[0].edited[0].time === 1 && /nearest whole frame/.test(t)); // 12.5 frames -> 13
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", shift: "-13f" }, (d) => d.results[0].edited[0].time === 0.48);
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", duration: 1 }, (d) => d.results[0].edited[1].time === 1.48 && Math.abs(d.results[0].edited[0].easeOut.influence - 16) < 0.5);
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", reverse: true }, (d) => d.results[0].edited[0].value[0] === 740);
  await step("edit_keyframes", { comp: COMP, layer: "Ctrl", property: "Position", interpolation: "hold", times: [0.48] }, (d) => d.results[0].edited.length === 1 && /hold/.test(d.results[0].edited[0].interpolation));
  await step("edit_shape", { comp: COMP, layer: "Dot", add: [{ type: "repeater", copies: 4, position: [60, 0], end_opacity: 0 }, "round_corners", { type: "gradient_fill", gradient_type: "radial" }] }, (d, t) => d.added.length === 3 && /Gradient colors/.test(t));
  await step("edit_shape", { comp: COMP, layer: "Dot", add_group: { shape: "ellipse", size: [40, 40], fill_color: "red", name: "Mini" } }, (d) => d.added[0].type === "group");
  await step("layer_styles", { comp: COMP, layer: "Batch R", styles: [{ type: "drop_shadow", opacity: 40, distance: 10, size: 20 }, { type: "stroke", color: "white", size: 3, position: "inside" }] }, (d) => d.styles[0].params.opacity === 40 && d.styles[1].params.style === 2);
  await step("arrange_layers", { comp: COMP, layers: ["Batch R"], operation: "align", align: ["left", "top"], margin: 50 }, (d) => Math.abs(d.layers[0].bounds.left - 50) < 1 && Math.abs(d.layers[0].bounds.top - 50) < 1);
  await step("arrange_layers", { comp: COMP, layers: ["Batch T", "Batch R"], operation: "stagger", step: "6f", start_time: 0 }, (d) => d.layers[0].inPoint === 0 && d.layers[1].inPoint === 0.24);
  await step("arrange_layers", { comp: COMP, layers: ["Batch R"], operation: "fit", fit: "width" }, (d) => Math.abs(d.layers[0].bounds.width - 1280) < 2);
  // frames and layer timing
  await step("add_shape_layer", { comp: COMP, shape: "rectangle", size: [100, 100], name: "Trim Me", fill_color: "#FF0000" });
  await step("quick_animate", { comp: COMP, layer: "Trim Me", animation: "fade_in", start_time: 1 }, (d) => d.trimmed?.inPoint === 1 && d.layerTime.outPoint === 4);
  await step("quick_animate", { comp: COMP, layer: "Trim Me", animation: "fade_out", start_time: 2, duration: "10f" }, (d) => d.trimmed?.outPoint === 2.44 && d.layerTime.inPoint === 1);
  await step("set_keyframes", { comp: COMP, layer: "Trim Me", property: "Rotation", keyframes: [{ time: 1.1, value: 0 }, { time: 1.5, value: 90 }] }, (d, t) => d.keyframes[0].time === 1.12 && /nearest whole frame/.test(t));
  await step("run_extendscript", { code: "var l = aemcp.findLayer(aemcp.findComp('" + COMP + "'), 'Trim Me'); l.property('ADBE Transform Group').property('ADBE Rotate Z').setValueAtTime(1.91, 45); return l.property('ADBE Transform Group').property('ADBE Rotate Z').numKeys;" }, (d) => d.result === 3);
  await step("get_layer", { comp: COMP, layer: "Trim Me" }, (d, t) => /offFrame/.test(t) && d.visible && d.visible.from === 1.04);
  await step("edit_keyframes", { comp: COMP, layer: "Trim Me", property: "Rotation", snap_to_frames: true }, (d) => d.snappedToFrames === 1 && d.results[0].edited.some((k) => k.time === 1.92));
  await step("add_shape_layer", { comp: COMP, shape: "ellipse", size: [80, 80], name: "Blinker" });
  await step("set_keyframes", { comp: COMP, layer: "Blinker", property: "Opacity", keyframes: [{ time: 1, value: 0 }, { time: 1.4, value: 100 }, { time: 2, value: 100 }, { time: 2.4, value: 0 }] });
  await step("layer_operation", { comp: COMP, layers: ["Blinker", "Ctrl"], operation: "trim_to_visible" }, (d) => d.trimmed[0].now.inPoint === 1 && d.trimmed[0].now.outPoint === 2.44 && /null/.test(d.skipped[0]));
  // motion references: a hand-made "Tap" in a REFS comp, copied onto another layer
  await step("create_composition", { name: "__AEMCP_TEST_REFS__", width: 1280, height: 720, duration: 2, frame_rate: 25, open: false });
  await step("add_shape_layer", { comp: "__AEMCP_TEST_REFS__", shape: "rectangle", size: [200, 80], name: "Tap" });
  await step("set_keyframes", { comp: "__AEMCP_TEST_REFS__", layer: "Tap", property: "Scale", keyframes: [{ time: "0f", value: 100 }, { time: "3f", value: 90 }, { time: "7f", value: 100 }], ease_influence: 70 });
  await step("ae_status", {}, (d) => d.motionReferences?.comps.some((c) => c.comp === "__AEMCP_TEST_REFS__" && c.layers[0].layer === "Tap"));
  await step("set_layer", { comp: COMP, layer: "Batch R", scale: 50 });
  await step("copy_animation", { comp: COMP, from_layer: "Tap", layers: ["Batch R"], start_time: 1 }, (d) => d.from.comp === "__AEMCP_TEST_REFS__" && d.targets[0].start === 1 && d.targets[0].end === 1.28 && /scale/.test(d.targets[0].copied[0]));
  await step("get_layer", { comp: COMP, layer: "Batch R" }, (d) => { const sc = d.animated.find((a) => /Scale/.test(a.path)); return sc && sc.keyframes[1].value[0] === 45 && sc.keyframes[2].value[0] === 50; });
  // error handling
  await step("get_layer", { comp: COMP, layer: "Dott" }, (t) => /LAYER_NOT_FOUND/.test(t) && /Dot/.test(t), { expectError: true });
  await step("set_property", { comp: COMP, layer: "Dot", property: "Nonexistent Thing", value: 1 }, (t) => /PROPERTY_NOT_FOUND/.test(t), { expectError: true });
  await step("apply_effect", { comp: COMP, layer: "Dot", effect: "Gausian Blurr" }, (t) => /EFFECT_NOT_FOUND|Close matches/.test(t), { expectError: true });
  await step("set_layer", { comp: COMP, layer: "Ctrl", position: [0, 0] }, (t) => /HAS_KEYFRAMES/.test(t), { expectError: true });
  await step("undo", {}, (d) => d.undone === 1);
} finally {
  if (!keep && startMaxId !== null) {
    // Comps, folders and the solids' footage items (which deleting a comp leaves behind in the Solids folder).
    await step("run_extendscript", {
      code: `var gone = 0; for (var i = app.project.numItems; i >= 1; i--) { var it = app.project.item(i); if (it.id > ${startMaxId} && !(it instanceof FolderItem && it.numItems > 0)) { it.remove(); gone++; } }
for (var j = app.project.numItems; j >= 1; j--) { var f = app.project.item(j); if (f.id > ${startMaxId} && f instanceof FolderItem && f.numItems === 0) { f.remove(); gone++; } }
return gone;`,
    }, (d) => d.result > 0);
    const left = await client.callTool({ name: "get_project", arguments: { search: "__AEMCP" } });
    check(JSON.parse(txt(left)).items.length === 0, "cleanup removed every test item");
  }
  await client.close();
}
console.log(failures ? `\n${failures} step(s) failed` : "\nAll live steps passed.");
process.exit(failures ? 1 : 0);
