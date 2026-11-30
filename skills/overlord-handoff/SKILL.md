---
name: overlord-handoff
description: Moving artwork from Illustrator to After Effects - with Overlord (Battle Axe) installed, or with the Illustrator MCP - then organizing and animating the resulting shape layers. Use when the user brings in Illustrator art, mentions Overlord, or asks to turn vector artwork into animatable layers.
requires: ~/Library/Application Support/Adobe/CEP/extensions/Overlord/CSXS/manifest.xml
---

# Illustrator → After Effects

## Overlord
Overlord pushes shapes from Illustrator to After Effects over its own connection (panel to panel). Its After Effects code is
compiled (jsxbin) and licensed, so Claude can't call it directly. The workflow:
1. Ask the user to select the artwork in Illustrator and push it with Overlord (the "Push" arrow, or the shortcut they set),
   into the comp you name (create it first with create_composition at the artboard size).
2. Then Claude takes over: `get_composition` lists the new shape layers (Overlord names them after the Illustrator layers/groups).
3. Organize: rename vague layers, set `label` colors per group, parent parts to nulls, center anchor points on each part
   (`set_layer {anchor_point}` with get_layer bounds, or AECrack `tc_tool {op:"anchor"}`), precompose logical groups.
4. Animate with the brief's style (quick_animate / set_keyframes / edit_shape trim paths for line drawings).

Overlord keeps shapes as native shape layers (editable paths, fills, strokes), so `edit_shape` works on them: trim paths
for draw-on, offset paths, round corners, wiggle paths.

## Illustrator MCP (no Overlord needed)
When the Illustrator MCP is also connected (tools named `mcp__illustrator__*`):
1. In Illustrator, prepare the art with its `ae-handoff` skill (one layer per animated part, named, expanded appearance).
2. Save the .ai, then `import_file {path, import_as: "composition_retain_layer_sizes"}` in After Effects:
   each Illustrator layer becomes a footage layer with its own size and anchor.
3. Convert to shapes when you need path animation: run_extendscript with
   `app.executeCommand(app.findMenuCommandId("Create Shapes from Vector Layer"))` on the selected layers
   (`findMenuCommandId` needs the menu name in After Effects' language: in French look the command up once with
   the French menu label, then keep its numeric id in the project notes).

## Checks
- After import, capture_frame to compare with the Illustrator artboard (colors, missing strokes, gradients become flat in shapes).
