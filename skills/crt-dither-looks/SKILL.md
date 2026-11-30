---
name: crt-dither-looks
description: Retro screen and print looks with the user's own tools - CRT Kit (CRT monitor, arcade, terminal, VHS-like screen looks with scanlines, masks, bloom, curvature) and DitherKit (1-bit, Game Boy, newspaper halftone, riso, hatching, ASCII). Use for retro, CRT, scanline, pixel, dither, halftone, ASCII or 8-bit looks.
requires: /Applications/Adobe After Effects */Scripts/ScriptUI Panels/CRT Kit.jsx, /Applications/Adobe After Effects */Scripts/ScriptUI Panels/DitherKit.jsx
---

# CRT Kit and DitherKit

Both scripts expose their engine when loaded with a test flag (no panel opens). Load them with run_extendscript:
```js
var dir = Folder.appPackage.parent.fsName + "/Scripts/ScriptUI Panels/";
$.global.CRTKIT_TEST_MODE = true; $.evalFile(new File(dir + "CRT Kit.jsx"));
$.global.DK_TEST_MODE = true;     $.evalFile(new File(dir + "DitherKit.jsx"));
return [!!$.global.CRTKitEngine, !!$.global.DitherKitEngine];
```

## CRT Kit (needs its CRTKit plug-in effect, installed in MediaCore)
- Looks: "Consumer TV", "Clean Monitor", "Arcade Cabinet", "Classic Video Game", "Broadcast Monitor", "Trinitron", "Green Terminal", ...
  List them: `var C = $.global.CRTKitEngine; var n = []; for (var i = 0; i < C.LOOKS.length; i++) n.push(C.LOOKS[i].name); return n;`
- Apply to a whole comp (adds a "CRT" adjustment layer):
  ```js
  var C = $.global.CRTKitEngine, comp = aemcp.findComp("Main");
  var look = null;
  for (var i = 0; i < C.LOOKS.length; i++) if (C.LOOKS[i].name === "Arcade Cabinet") look = C.LOOKS[i];
  var s = look ? C.expandLook(look) : {};
  s.curve = 30; s.scanAmt = 60;               // any overrides
  return C.apply(comp, s, look ? C.lookIndex(look.name) : 1) ? "ok" : "failed";
  ```
  Useful settings: resOn/lines (fake low resolution), convX/bleed/soft (color bleed), maskType/maskSize/maskStrength (shadow mask),
  scanSize/scanAmt/scanThick/scanSoft (scanlines), glow/bloomRadius/halation, curve/vignette/corner (tube shape), flicker, noise, phosphor.
- Then tweak the effect on the "CRT" layer like any other effect (get_layer shows its parameters).

## DitherKit
- Looks: "Classic 1-bit", "Fine Stipple", "Game Boy", "Newspaper Halftone", "Amber Terminal", "Scanline Phosphor",
  "Blueprint Hatch", "Riso Print", "8-Color Retro", "64-Color Console", "Bayer > Halftone", "Shadow Hatching", "Boiling Noise".
- Apply on one layer or the whole comp:
  ```js
  var D = $.global.DitherKitEngine, comp = aemcp.findComp("Main"), look = null;
  for (var i = 0; i < D.LOOKS.length; i++) if (D.LOOKS[i].name === "Riso Print") look = D.LOOKS[i];
  var s = D.expandLook(look);
  s.pixel = 2;                                   // overrides: pixel, levels, amount, threshold, contrast, gamma...
  D.applyToComp(comp, s);                        // or D.apply(comp, comp.layer("Photo"), s)
  return "ok";
  ```
- ASCII: `D.ASCII.apply(comp, targetLayer, settings, extras)`.

## Tips
- Dither and CRT on top of everything else; texture (grain) under them looks better than over.
- These looks are resolution-dependent: preview at Full resolution (capture_frame renders full) before judging.
