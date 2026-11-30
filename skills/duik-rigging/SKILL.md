---
name: duik-rigging
description: Character rigging and animation in After Effects with Duik Angela (installed as a ScriptUI panel) or native tools - bones, IK, auto-rig of arms/legs/spine, controllers, walk cycles, wiggles and automation. Use when the user wants to rig or animate a character, limbs, IK, puppets, or mentions Duik.
requires: /Applications/Adobe After Effects */Scripts/ScriptUI Panels/Duik Angela.jsx
---

# Rigging with Duik (and without)

## What can be scripted
Duik Angela (17.x) is installed as `Scripts/ScriptUI Panels/Duik Angela.jsx`. Its scripting API (`Duik.Rig.auto`,
`Duik.Constraint.ik`, `Duik.Bone.arm`...) is bundled INSIDE that panel and is not reachable from other scripts.
- **Best path**: the user does the rigging clicks in the Duik panel (select layers → Auto-rig / IK), and Claude prepares
  everything around it: layer naming, anchor points at the joints, parenting order, controllers' animation, walk cycles.
- **Fully scripted path**: the standalone Duik API (`DuAEF_Duik_api.jsxinc`, free from rxlaboratory.org, "Duik Angela API")
  can be put in `~/Library/Application Support/ae-mcp/skills/duik-rigging/` (or anywhere). Then with run_extendscript:
  ```js
  #include "~/Library/Application Support/ae-mcp/skills/duik-rigging/DuAEF_Duik_api.jsxinc"
  // or: $.evalFile(new File("…/DuAEF_Duik_api.jsxinc"));
  var comp = app.project.activeItem;
  Duik.Constraint.ik();          // two-layer IK on the selected layers (upper, lower, controller)
  Duik.Rig.auto();               // auto-rig the selected bones/structures
  ```
  Check the API's docs (duik.rxlab.guide) for exact signatures; they change between versions.

## Prepare a character for rigging (Claude can do all of this)
1. One layer per limb segment: `Arm upper L`, `Arm lower L`, `Hand L`, ... (rename with set_layer).
2. Anchor points ON the joints (shoulder, elbow, wrist): `set_layer {anchor_point}` while keeping the layer in place
   (compute from the layer bounds with get_layer), or AECrack `tc_tool {op:"anchor"}`.
3. Parent chain: hand → lower arm → upper arm → body → root null (`set_layer {parent}`).
4. Controllers: nulls named `C Hand L`, `C Foot R`, `C Body` placed at the joints.

## Native IK without Duik (two bones)
On the lower bone's rotation and the upper bone's rotation, a law-of-cosines expression driven by a controller null works
for 2D limbs; prefer Duik when available, it handles flips and stretch.

## Walk cycle essentials
- Cycle 24 or 32 frames at 24/25 fps (12/16 per step). Contact, down, passing, up poses on frames 0, 3, 6, 9 of each step.
- Body moves down on "down" poses (-8 to -15 px), up on "passing/up".
- Loop with `loopOut("cycle")` on every animated property, or Duik's Walk Cycle automation.
- Offset arms opposite to legs; add 1-2 frames of delay on hands for overlap (expressions-toolkit: delays).

## Automation (with the API or the Duik panel)
- Wiggle, Swink (swing/blink), Wheel, Kleaner (follow-through/anticipation), Effector, Motion Trail, Looper, Randomize.

## Checks
- Scrub with capture_frame frames: 8 over one cycle; feet must not slide on contact frames.
