---
name: impulse-physics
description: 2D rigid-body physics in After Effects with Impulse (the user's own script) - drop, bounce, collide and pile up layers with gravity, walls and floors, then bake the motion to keyframes. Use for falling objects, bouncing logos, piles of icons, physics-based reveals.
requires: /Applications/Adobe After Effects */Scripts/ScriptUI Panels/Impulse.jsx, ~/apps/impulse/dist/Impulse.jsx
---

# Impulse physics

Impulse simulates the comp's visible 2D layers as rigid bodies (Box2D-style) and bakes the result to keyframes.

## Load without the panel
```js
$.global.IMPULSE_NO_UI = true;
var f = new File(Folder.appPackage.parent.fsName + "/Scripts/ScriptUI Panels/Impulse.jsx");
if (!f.exists) f = new File("~/apps/impulse/dist/Impulse.jsx");
$.evalFile(f);
return Impulse.version;
```
`Folder.appPackage` is the After Effects .app; adjust if the script lives elsewhere.

## Set up the scene
- Every enabled layer in the comp is a body. Defaults: nulls are static, parented layers and full-frame footage are off,
  everything else is dynamic. Turn a layer off for the simulation by hiding it (`set_layer {enabled: false}`) or set its body type.
- Per-layer and world settings are stored in the project (XMP) by `Impulse.AE.saveSettings(comp, settings)`:
  ```js
  var comp = aemcp.findComp("Drop");
  var s = Impulse.AE.loadSettings(comp);
  s.world.floor = true; s.world.left = true; s.world.right = true; s.world.gravity = 9.81;
  var key = Impulse.AE.layerKey(comp.layer("Logo"));
  s.bodies[key] = { type: "dynamic", shape: "auto", density: 1, friction: 0.4, bounce: 0.5, vx: 0, vy: 0, spin: 0 };
  Impulse.AE.saveSettings(comp, s);
  ```
  Body: type dynamic|static|kinematic|off, shape auto|box|circle, density, friction (0-1), bounce (0-1), linDamp, angDamp,
  gravityScale, collide, inherit (start from the layer's own animation), vx/vy/spin (initial velocity).
  World: gravity (m/s²), gravityAngle, ppm (pixels per meter, 100), substeps, start/end (seconds), floor/left/right/ceiling walls,
  wallFriction, wallBounce.

## Simulate and bake (one undo step)
```js
return Impulse.AE.run(aemcp.findComp("Drop"), {});   // {baked, frames, bodies, simMs, notes}
```
`Impulse.AE.resetComp(comp)` removes the bake and restores the original animation.

## Tips
- Start layers above the frame with a little rotation for natural tumbling; stagger their in points (arrange_layers stagger) for a pile.
- Bounce 0.2-0.4 feels heavy, 0.6-0.8 rubbery. Raise substeps for fast small objects that tunnel through walls.
- After baking, refine: `edit_keyframes` can retime the baked keys; capture_frame frames: 8 to check.
