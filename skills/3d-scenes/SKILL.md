---
name: 3d-scenes
description: Build and animate 3D in After Effects - 3D layers, the Advanced 3D renderer, cameras with nulls, lights and shadows, extruded text and shapes, imported 3D models (glTF/OBJ/FBX), environment lights, depth of field and parallax. Use for anything with depth, camera moves, extrusion or 3D models.
---

# 3D in After Effects

## Renderer first
- Switch the comp to the Advanced 3D renderer (After Effects 2024+) with run_extendscript:
  `var c = aemcp.findComp("Main"); c.renderer = "ADBE Advanced 3d"; return c.renderers;` (the list shows what this version has).
  Needed for 3D models, extrusion with real bevels, environment lights and soft shadows. Classic 3D is faster but flat.
- Check `ae_status` capabilities: older versions only have Classic 3D and Cinema 4D renderers.

## Layers in space
- `set_layer {three_d: true}` on each layer that lives in space. Position becomes [x, y, z]: z > 0 is AWAY from the camera.
- Parallax: spread layers in depth (background z 2000, mid 600, foreground -300); scale far layers up so they still fill the frame
  (scale ≈ 100 × (camera distance + z) / camera distance).
- Never animate 30 layers' z individually for a camera move: move the camera.

## Camera rig (the standard)
1. `add_camera_layer {name: "Camera", zoom: 1500}` (a one-node camera parented to a null is the easiest to animate).
2. `add_null_layer {name: "Cam Ctrl"}`, `set_layer {layer: "Cam Ctrl", three_d: true}`, parent the camera to it.
3. Animate the NULL: position for dolly/track, rotation Y for orbit, and only the camera's Zoom for focal changes.
4. Ease camera moves long and soft: `edit_keyframes {easing: "ease_in_out_cubic"}` or influence 70-85 %; avoid linear starts.
5. Depth of field: `add_camera_layer {depth_of_field: true, aperture: 60}`, then link Focus Distance to the subject:
   `set_expression {layer: "Camera", property: "Camera Options/Focus Distance", expression: "length(toWorld([0,0,0]), thisComp.layer('Subject').toWorld(thisComp.layer('Subject').anchorPoint))"}`.

## Lights
- `add_light_layer {light_type: "spot" | "point" | "parallel" | "ambient", casts_shadows: true, intensity, color}`
  (environment lights: create one then set Light Options > Light Type with set_property, After Effects 2024+).
- A key light (spot or parallel, warm, intensity 100-130 %, casts shadows), a fill (cooler, 30-50 %, no shadows) and an ambient (10-20 %).
- Layers must accept/cast shadows: Material Options > Casts Shadows "On" (set_property on `Material Options/Casts Shadows`).
- Environment light (Advanced 3D): import an HDRI, add a light of type environment and set its source to the HDRI layer.

## Extrusion
- Text or shape layers: Geometry Options > Extrusion Depth (Advanced 3D or Cinema 4D renderer). Bevel Style "Angular"/"Convex", depth 2-10.
- Different material for sides: Geometry Options > Side color (Advanced 3D, AE 24.1+).

## 3D models (glTF / GLB / OBJ / FBX)
1. `import_file {path: ".../model.glb"}`, then `add_project_item_to_comp`.
2. The model layer has its own Transform and an Animation section for baked glTF animations.
3. Light it with an environment light: without one, models look flat.

## Cinema 4D / Element 3D
- Not installed on this machine by default (check `list_effects` for "Element"). Prefer Advanced 3D.

## Checks
- capture_frame with frames: 6 to check the camera move reads; watch for layers popping through each other (z-fighting: separate them by at least 1 px in z).
- Render time grows with shadows, DOF and motion blur: say so before rendering.
