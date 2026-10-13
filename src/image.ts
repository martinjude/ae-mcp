import { PNG } from "pngjs";

/**
 * Downscale (box filter) and flatten a PNG onto a background color so the model sees what the
 * After Effects viewer shows. Returns PNG bytes.
 */
export function preparePreview(buf: Buffer, maxSize: number, bg: [number, number, number] | null): { data: Buffer; width: number; height: number } {
  const src = PNG.sync.read(buf);
  const scale = Math.min(1, maxSize / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const dst = new PNG({ width: w, height: h });
  const [br, bgG, bb] = bg ? bg.map((c) => Math.round(c * 255)) : [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y / scale), sy1 = Math.max(sy0 + 1, Math.min(src.height, Math.floor((y + 1) / scale)));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x / scale), sx1 = Math.max(sx0 + 1, Math.min(src.width, Math.floor((x + 1) / scale)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * src.width + sx) * 4;
          const al = src.data[i + 3];
          r += src.data[i] * al; g += src.data[i + 1] * al; b += src.data[i + 2] * al; a += al; n++;
        }
      }
      const o = (y * w + x) * 4;
      const alpha = a / n / 255;
      const cr = a ? r / a : 0, cg = a ? g / a : 0, cb = a ? b / a : 0;
      if (bg) {
        dst.data[o] = Math.round(cr * alpha + br * (1 - alpha));
        dst.data[o + 1] = Math.round(cg * alpha + bgG * (1 - alpha));
        dst.data[o + 2] = Math.round(cb * alpha + bb * (1 - alpha));
        dst.data[o + 3] = 255;
      } else {
        dst.data[o] = Math.round(cr); dst.data[o + 1] = Math.round(cg); dst.data[o + 2] = Math.round(cb);
        dst.data[o + 3] = Math.round(alpha * 255);
      }
    }
  }
  return { data: PNG.sync.write(dst), width: w, height: h };
}
