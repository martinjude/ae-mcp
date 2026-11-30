---
name: ui-motion
description: Animate product UI and app mockups in After Effects - cursor clicks and taps, buttons, cards and modals, lists and staggered grids, scrolling screens, toggles, loaders, number counters, phone/browser frames. Use for SaaS promos, app demos, UI explainers and interface animation.
---

# UI motion

## Timing system (pick one and keep it)
- Micro (taps, toggles, hovers): 6-8 frames at 30 fps (200-260 ms).
- Medium (cards, modals, panels): 10-14 frames.
- Large (screen transitions, scrolling pages): 16-24 frames.
- Easing: ease-out for things that appear (`ease_out_cubic`/`ease_out_quint`), ease-in for things that leave,
  ease-in-out for things that move from A to B. Material-like: `cubic-bezier [0.2, 0, 0, 1]`.

## Use the user's motion references
- If ae_status lists motion references ("Click", "Enter from left", "Card in"...), apply them with
  `copy_animation {from_layer: "Click", layers: [...]}` instead of inventing. If missing and the user cares, suggest they animate
  one example in a "Motion References" comp (the `/mcp__after-effects__motion_references` prompt sets it up).

## Recipes
- **Cursor click**: cursor (shape or imported SVG) moves with ease-in-out, arrives 3-4 frames before the click;
  click = cursor scale 100→85→100 over 6 frames + the button scale 100→96→100 + a ripple circle (scale 0→250 %, opacity 40→0, 12 frames).
- **Card in**: position y +40 px → 0 and opacity 0 → 100 over 12 frames ease-out, scale 96→100 %. Stagger cards 2-3 frames (`arrange_layers {operation: "stagger", step: "2f"}`).
- **Modal**: background dim (black solid 0→50 % in 8 frames), modal scale 92→100 % + opacity, ease-out-back with a slight overshoot.
- **Scroll**: put the long screen in a precomp, animate its position y in the phone frame comp; ease-in-out with a long tail,
  or several short scrolls with holds. Mask it to the screen with a track matte.
- **Toggle**: knob position with ease-out-back (8 frames), track color change at the midpoint.
- **Loader**: rotation loop (`loopOut("cycle")`) or trim paths on an ellipse (end 0→100, offset with time).
- **Counter**: expressions-toolkit skill (counter on Source Text).

## Structure
- One precomp per screen; the main comp holds device frames, cursor and transitions.
- Name layers after the UI element ("Button Primary", "Card 2"); use `label` colors to group.
- Keep UI on whole pixels at rest; turn motion blur on for moves faster than ~1 screen/s.

## Checks
- capture_frame frames: 6 on each interaction; make sure the cursor arrives before the click and nothing pops in one frame.
