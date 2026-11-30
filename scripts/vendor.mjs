// Copies the browser libraries the panel uses into panel/vendor (CEP panels can't load from node_modules,
// and a linked or copied panel must be self-contained), and makes node-pty's macOS helper executable.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "panel", "vendor", "xterm");
const files = [
  ["@xterm/xterm/lib/xterm.js", "xterm.js"],
  ["@xterm/xterm/css/xterm.css", "xterm.css"],
  ["@xterm/addon-fit/lib/addon-fit.js", "addon-fit.js"],
];
mkdirSync(out, { recursive: true });
// The repo is "type": "module"; the panel loads these UMD files with CEP's require(), so this folder is CommonJS.
writeFileSync(join(root, "panel", "vendor", "package.json"), JSON.stringify({ type: "commonjs" }) + "\n");
let n = 0;
for (const [src, dest] of files) {
  const from = join(root, "node_modules", src);
  if (!existsSync(from)) { console.warn(`vendor: ${src} missing (npm install first); keeping the existing copy`); continue; }
  copyFileSync(from, join(out, dest));
  n++;
}
const pre = join(root, "node_modules", "node-pty", "prebuilds");
if (existsSync(pre)) for (const d of readdirSync(pre)) { const h = join(pre, d, "spawn-helper"); if (existsSync(h)) chmodSync(h, 0o755); }
console.log(`vendor: ${n} file(s) -> panel/vendor/xterm`);
