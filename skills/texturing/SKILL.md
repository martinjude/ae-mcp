---
name: texturing
description: Give flat motion design a tactile, printed or filmic texture - grain, paper, noise, halftone, risograph, boiling edges, displacement and texture mattes - with native After Effects effects. Use when the user asks for texture, grain, a hand-made, print, analog, gritty or organic look.
---

# Texturing in After Effects

Texture sits ON TOP of clean animation: build the motion first, then add texture on adjustment layers
or per layer, so it stays editable and can be switched off for review renders.

## Grain (the 90% case)
1. `add_adjustment_layer {name: "Grain"}` at the top, full comp duration.
2. `apply_effect {layer: "Grain", effect: "Add Grain"}` (match name `VISINF Grain Implant`): Intensity 0.4-0.8,
   Size 0.8-1.2. Or the faster `Noise` (`ADBE Noise`) at 4-8 % with Use Color Noise off.
3. Grain must move: Add Grain animates by default; for a "boiling" 12 fps feel add `Posterize Time` (`ADBE Posterize Time`) at 12 on the same adjustment layer, ABOVE the grain in the stack.
4. Blend: set the adjustment layer to `Overlay` or `Soft Light` at 30-60 % opacity (`set_layer {blend_mode, opacity}`).

## Paper / print texture
- Generated: a solid "Paper" + `Fractal Noise` (`ADBE Fractal Noise`, Fractal Type "Dynamic Twist", Contrast 150-250,
  Complexity 6-8, Scale 30-60) + `Tint` to warm paper colors; blending mode `Multiply` 20-40 %.
- Fibres: a second Fractal Noise with Uniform Scale off, Scale Width 600 / Height 20 (stretched), `Screen` 10 %.
- Imported scans: `import_file` a paper JPG, `add_project_item_to_comp`, blending mode `Multiply` or `Linear Burn`.

## Rough, boiling edges (hand-made look)
On a shape or text layer, effect order matters:
1. `Turbulent Displace` (`ADBE Turbulent Displace`): Amount 15-40, Size 2-6, Complexity 2.
2. Make it boil: expression on Evolution `Math.floor(time * 12) * 45` (`set_expression`).
3. Optional `Roughen Edges` (`ADBE Roughen Edges`): Border 3-8, Edge Sharpness 1.5, Evolution with the same expression.

## Halftone / riso
- After Effects has no native luminance halftone. When DitherKit is installed, use it (crt-dither-looks skill:
  "Newspaper Halftone", "Riso Print" looks). Otherwise approximate: a white solid with `CC Ball Action`
  (Grid Spacing 8-14, Ball Size 60-100) as a dot screen, used as a luma or alpha track matte over the artwork.
- Riso: limit to 2 inks with `Tint` (map black/white to the two ink colors), then duplicate the layer, offset it
  2-4 px and set it to `Multiply` for misregistration; `Turbulent Displace` 2-4 px on one copy adds wobble.

## Texture inside shapes (texture matte)
1. Put the texture layer (noise, scan, footage) directly ABOVE the shape.
2. On the texture layer: `set_layer {track_matte: {layer: "<shape>", type: "alpha"}}` (alpha matte of the shape).
3. Animate the shape; the texture follows its silhouette.

## Light & film
- Vignette: adjustment layer + `Lumetri Color` > Vignette, or an ellipse mask feathered 400 px, inverted, black solid `Multiply` 40 %.
- Film flicker: Exposure with expression `wiggle(12, 0.05)`.
- Chromatic aberration: duplicate, `Shift Channels` per copy (red / blue only), offset 2-3 px, blending `Screen`.
- Glow: `Glow` (`ADBE Glo2`) threshold 60-80 %, radius 20-60, or layer_styles outer glow for UI.

## Checks
- capture_frame at 100 %: grain reads as texture, not dirt. On a contact sheet (frames: 6) it should visibly change between frames.
- Keep text readable: texture under 40 % over typography.
- Tell the user texture effects are slow to preview; offer to switch the adjustment layer off (`set_layer {enabled: false}`) while animating.
