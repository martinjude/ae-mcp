---
name: project-cleanup
description: Clean and organize an After Effects project before delivery or handoff - folder structure, naming, unused and duplicate footage, missing files, empty folders, render queue, reduce project. Always a dry run and a summary first. Use when the user asks to clean, tidy, organize, prepare for handoff, or "collect" a project.
---

# Project cleanup

Cleanup is destructive in ways the user may not notice until later. Always:
1. **Save first**: `project_file {operation: "save"}` (or ask if the project is unsaved), so the user can go back.
2. **Scan and show a plan** (dry run) - what moves, what gets renamed, what gets removed - and wait for the user's OK.
3. Apply in one step, then summarize the result in a few lines.

## Scan
- `get_project` (all items, folders, used-in counts) and `ae_status` (missing footage is in the project snapshot).
- With AECrack installed (see the aecrack skill), `tc_project_scan()` returns counts, unused items, missing files,
  duplicate footage and empty folders in one call:
  ```js
  var d = Folder("~/apps/aecrack/jsx").fsName;
  $.evalFile(d + "/host.jsx"); $.evalFile(d + "/project.jsx");
  return tc_project_scan();
  ```

## Standard folder structure
```
01 Comps        main and deliverable comps (top level: not used in any other comp)
02 Precomps     comps used inside other comps
03 Footage      video, image sequences
04 Images       stills, PSD/AI layers
05 Audio
06 Solids       (After Effects keeps its own "Solids" folder: move it here or leave it)
07 Motion References  (the user's hand-made references: never rename or delete)
```
- With AECrack: `tc_project_clean(JSON-string {organize: true, everything: false, names: {...}, remove: [], dedupe: false, emptyFolders: true, dry: true})`
  returns `plan` (dry run); run again with `dry: false` to apply. `remove: [ids]` deletes the unused items the user approved.
- Without AECrack: `manage_project_item` (move / rename / create folder / delete), batched.

## Naming
- Comps: `PROJECT_Name_v01` style only if the user wants it; otherwise keep their names and only fix "Comp 1", "Comp 2" duplicates.
- Layers: rename "Shape Layer 7", "Null 3", "Medium Gray-Blue Solid 2" after what they are (`set_layer {name}`), only inside comps the user points at.

## Remove (only with approval)
- Unused footage (used in 0 comps), duplicate footage (same file imported twice: consolidate), empty folders.
- Never remove: comps (even unused ones may be alternates), anything inside "Motion References", the render queue.
- After Effects' own "Reduce Project" / "Remove Unused Footage" commands exist (File > Dependencies) but act on everything at once: prefer the item-by-item plan.

## Missing files
- List them with their last known paths; offer to relink (`run_extendscript` with `item.replace(new File(path))`) if the user tells you where the files are.

## Render queue
- Remove finished/old items only if the user asks; list what is queued.

## Report
"Moved 42 items into 6 folders, renamed 9 layers, removed 7 unused items (3 duplicate PNGs), 2 files still missing: …" and remind them it is one undo step.
