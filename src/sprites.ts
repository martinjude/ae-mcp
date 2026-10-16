import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { paths } from "./paths.js";

/*
 * 8-bit robot the AE MCP Bridge panel animates to show what Claude is doing (idle, thinking,
 * inspecting, editing, waiting for you, error, done...). Frames are drawn here on a 20x16 grid,
 * written as PNGs into bridge/sprites with a manifest, and hot-loaded by the panel like the engine:
 * new art ships with the server, no panel reinstall.
 */

const W = 20, H = 16, SCALE = 3;

const PALETTE: Record<string, [number, number, number]> = {
  k: [27, 27, 47], // outline, visor
  b: [153, 153, 255], // body (After Effects lavender)
  d: [96, 92, 200], // body shade
  w: [244, 244, 250],
  y: [255, 211, 77],
  o: [255, 159, 67],
  r: [255, 90, 90],
  g: [82, 210, 115],
  c: [90, 209, 255],
  s: [150, 150, 165],
};

type Grid = (string | null)[][];
const blank = (): Grid => Array.from({ length: H }, () => Array<string | null>(W).fill(null));
const px = (g: Grid, x: number, y: number, c: string | null) => { if (x >= 0 && x < W && y >= 0 && y < H) g[y][x] = c; };
const rect = (g: Grid, x: number, y: number, w: number, h: number, c: string) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(g, x + i, y + j, c); };
/** Draw rows of palette letters; "." is transparent. */
const stamp = (g: Grid, x: number, y: number, rows: string[]) => rows.forEach((r, j) => [...r].forEach((c, i) => { if (c !== ".") px(g, x + i, y + j, c); }));

type Eyes = "open" | "blink" | "up" | "right" | "wide" | "x" | "happy";
interface Bot { eyes?: Eyes; eye?: string; tip?: string; chest?: string; arms?: "down" | "up" | "right_up" | "right_forward"; dx?: number; dy?: number }

function robot(o: Bot = {}): Grid {
  const g = blank(), dx = o.dx ?? 0, dy = o.dy ?? 0;
  const P = (x: number, y: number, c: string) => px(g, x + dx, y + dy, c);
  const R = (x: number, y: number, w: number, h: number, c: string) => rect(g, x + dx, y + dy, w, h, c);
  // antenna
  R(6, 0, 2, 1, o.tip ?? "y");
  R(6, 1, 2, 1, "k");
  // head with a dark visor
  R(2, 2, 10, 1, "k");
  R(1, 3, 1, 6, "k");
  R(12, 3, 1, 6, "k");
  R(2, 3, 10, 5, "b");
  R(2, 8, 10, 1, "d");
  R(2, 9, 10, 1, "k");
  R(3, 4, 8, 4, "k");
  // eyes
  const e = o.eye ?? "c";
  switch (o.eyes ?? "open") {
    case "open": R(4, 5, 2, 2, e); R(8, 5, 2, 2, e); break;
    case "blink": R(4, 6, 2, 1, e); R(8, 6, 2, 1, e); break;
    case "up": R(4, 4, 2, 2, e); R(8, 4, 2, 2, e); break;
    case "right": R(5, 5, 2, 2, e); R(9, 5, 2, 2, e); break;
    case "wide": R(4, 4, 2, 3, e); R(8, 4, 2, 3, e); break;
    case "happy": for (const x0 of [3, 7]) { P(x0, 6, e); P(x0 + 1, 5, e); P(x0 + 2, 6, e); } break;
    case "x": for (const x0 of [3, 7]) { P(x0, 4, e); P(x0 + 2, 4, e); P(x0 + 1, 5, e); P(x0, 6, e); P(x0 + 2, 6, e); } break;
  }
  // body
  R(4, 10, 6, 1, "k");
  R(3, 11, 1, 3, "k");
  R(10, 11, 1, 3, "k");
  R(4, 11, 6, 2, "b");
  R(4, 13, 6, 1, "d");
  R(6, 12, 2, 1, o.chest ?? "g");
  R(4, 14, 6, 1, "k");
  R(4, 15, 2, 1, "k");
  R(8, 15, 2, 1, "k");
  // arms
  const arms = o.arms ?? "down";
  if (arms === "up") { P(2, 11, "k"); P(1, 10, "k"); P(11, 11, "k"); P(12, 10, "k"); }
  else { P(2, 12, "k"); P(1, 13, "k"); }
  if (arms === "down") { P(11, 12, "k"); P(12, 13, "k"); }
  if (arms === "right_up") { P(11, 11, "k"); P(12, 10, "k"); }
  if (arms === "right_forward") { P(11, 12, "k"); P(12, 12, "k"); }
  return g;
}

const Z_BIG = ["wwww", "..w.", ".w..", "wwww"];
const Z_SMALL = ["www", "..w", ".w.", "www"];
const BUBBLE = [".www.", "wwwww", "wwwww", ".www."];
const LENS = [".ww.", "wccw", "wccw", ".ww."];
const SPARKLE = [".y.", "yyy", ".y."];
const BANG = ["yy", "yy", "yy", "yy", "..", "yy"];

const gray = (g: Grid): Grid => g.map((row) => row.map((c) => (c === null ? null : c === "k" ? "k" : "s")));

/** Every frame by name. */
function frames(): Record<string, Grid> {
  const f: Record<string, Grid> = {};
  f["idle-0"] = robot({ tip: "y" });
  f["idle-1"] = robot({ tip: "o" });
  f["idle-2"] = robot({ tip: "y", eyes: "blink" });

  // z's float up: small one first, then a big one, then the big one alone
  for (let i = 0; i < 3; i++) {
    const g = robot({ eyes: "blink", eye: "d", tip: "s", chest: "d" });
    if (i < 2) stamp(g, 13, 7, Z_SMALL);
    if (i > 0) stamp(g, 15, i === 1 ? 2 : 1, Z_BIG);
    f[`sleep-${i}`] = g;
  }

  const thinkSteps = [1, 2, 3, 4, 5];
  thinkSteps.forEach((step, i) => {
    const g = robot({ eyes: "up", chest: "c", tip: i % 2 ? "c" : "w" });
    px(g, 13, 6, "w");
    if (step >= 2) px(g, 14, 4, "w");
    if (step >= 3) {
      stamp(g, 15, 0, BUBBLE);
      for (let d = 0; d < step - 2; d++) px(g, 16 + d, 2, "k");
    }
    f[`think-${i}`] = g;
  });

  for (let i = 0; i < 4; i++) {
    const g = robot({ eyes: "right", chest: "c", arms: "right_up", tip: "c" });
    const y = i % 2 ? 4 : 5;
    stamp(g, 14, y, LENS);
    px(g, 13, y + 4, "o");
    px(g, 12, y + 5, "o");
    if (i === 1 || i === 2) px(g, 15, y + 1, "w");
    f[`look-${i}`] = g;
  }

  {
    const up = robot({ eyes: "wide", eye: "c", chest: "o", arms: "right_up", tip: "o" });
    rect(up, 13, 5, 1, 5, "o");
    stamp(up, 12, 3, ["kkk", "kks"]);
    f["act-0"] = up;
    for (let i = 1; i <= 2; i++) {
      const down = robot({ eyes: "open", eye: "c", chest: i === 1 ? "y" : "o", arms: "right_forward", tip: "y" });
      rect(down, 13, 12, 3, 1, "o");
      stamp(down, 16, 11, ["kk", "ks", "kk"]);
      if (i === 1) { px(down, 19, 10, "y"); px(down, 19, 14, "y"); px(down, 18, 9, "y"); }
      else { px(down, 19, 12, "y"); px(down, 18, 15, "y"); px(down, 17, 9, "y"); px(down, 19, 9, "w"); }
      f[`act-${i}`] = down;
    }
  }

  for (let i = 0; i < 2; i++) {
    const g = robot({ eyes: "wide", eye: "y", chest: "y", tip: "r" });
    stamp(g, 15, i ? 2 : 1, BANG);
    f[`alert-${i}`] = g;
  }

  f["oops-0"] = robot({ eyes: "x", eye: "r", chest: "r", tip: "r", dx: -1 });
  f["oops-1"] = robot({ eyes: "x", eye: "r", chest: "r", tip: "r", dx: 1 });

  for (let i = 0; i < 2; i++) {
    const g = robot({ eyes: "happy", eye: "g", chest: "g", tip: "g", arms: "up" });
    stamp(g, i ? 16 : 14, i ? 6 : 2, SPARKLE);
    if (i) px(g, 14, 1, "y"); else px(g, 18, 8, "y");
    f[`happy-${i}`] = g;
  }

  f["off-0"] = gray(robot({ eyes: "blink", tip: "s", chest: "s" }));
  return f;
}

/** Animation per panel state: frame duration and the frame sequence (names can repeat). */
const STATES: Record<string, { ms: number; frames: string[] }> = {
  idle: { ms: 300, frames: ["idle-0", "idle-0", "idle-1", "idle-1", "idle-0", "idle-0", "idle-1", "idle-1", "idle-2", "idle-0"] },
  sleep: { ms: 600, frames: ["sleep-0", "sleep-1", "sleep-2"] },
  think: { ms: 350, frames: ["think-0", "think-1", "think-2", "think-3", "think-4", "think-4"] },
  look: { ms: 250, frames: ["look-0", "look-1", "look-2", "look-3"] },
  act: { ms: 150, frames: ["act-0", "act-0", "act-1", "act-2"] },
  alert: { ms: 300, frames: ["alert-0", "alert-1"] },
  oops: { ms: 120, frames: ["oops-0", "oops-1"] },
  happy: { ms: 250, frames: ["happy-0", "happy-1"] },
  off: { ms: 1000, frames: ["off-0"] },
};

function toPng(g: Grid): Buffer {
  const png = new PNG({ width: W * SCALE, height: H * SCALE });
  for (let y = 0; y < H * SCALE; y++) {
    for (let x = 0; x < W * SCALE; x++) {
      const c = g[Math.floor(y / SCALE)][Math.floor(x / SCALE)];
      const i = (y * W * SCALE + x) * 4;
      if (c === null) { png.data[i + 3] = 0; continue; }
      const rgb = PALETTE[c];
      png.data[i] = rgb[0]; png.data[i + 1] = rgb[1]; png.data[i + 2] = rgb[2]; png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/** Write the sprite PNGs + manifest.json into the bridge folder when they changed. Returns the folder. */
export function ensureSprites(dir = paths.sprites): string {
  const all = frames();
  const pngs = Object.fromEntries(Object.entries(all).map(([name, g]) => [name, toPng(g)]));
  const hash = createHash("sha1");
  for (const [name, buf] of Object.entries(pngs)) hash.update(name).update(buf);
  hash.update(JSON.stringify(STATES));
  const version = hash.digest("hex").slice(0, 10);
  const manifestFile = join(dir, "manifest.json");
  try {
    if (JSON.parse(readFileSync(manifestFile, "utf8")).version === version) return dir;
  } catch { /* missing or old */ }
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith(".png")) try { unlinkSync(join(dir, f)); } catch { /* in use */ }
  for (const [name, buf] of Object.entries(pngs)) writeFileSync(join(dir, `${name}.png`), buf);
  const manifest = {
    version, width: W * SCALE, height: H * SCALE,
    states: Object.fromEntries(Object.entries(STATES).map(([k, v]) => [k, { ms: v.ms, frames: v.frames.map((n) => `${n}.png`) }])),
  };
  writeFileSync(`${manifestFile}.tmp`, JSON.stringify(manifest));
  renameSync(`${manifestFile}.tmp`, manifestFile);
  return dir;
}

/** Contact sheet of every frame (for checking the art), as PNG. */
export function spriteSheet(): Buffer {
  const all = Object.values(frames());
  const cols = 6, rows = Math.ceil(all.length / cols), cw = W + 2, ch = H + 2;
  const sheet: Grid = Array.from({ length: rows * ch }, () => Array<string | null>(cols * cw).fill(null));
  all.forEach((g, n) => g.forEach((row, y) => row.forEach((c, x) => { sheet[Math.floor(n / cols) * ch + y + 1][(n % cols) * cw + x + 1] = c; })));
  const png = new PNG({ width: cols * cw * 4, height: rows * ch * 4 });
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const c = sheet[Math.floor(y / 4)][Math.floor(x / 4)], i = (y * png.width + x) * 4;
    const rgb = c ? PALETTE[c] : [58, 58, 66];
    png.data[i] = rgb[0]; png.data[i + 1] = rgb[1]; png.data[i + 2] = rgb[2]; png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

export const spritesExist = () => existsSync(join(paths.sprites, "manifest.json"));
