// Copies the browser libraries and fonts the panel uses into panel/vendor (CEP panels can't load from node_modules,
// and a linked or copied panel must be self-contained), and makes node-pty's macOS helper executable.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "panel", "vendor");
const files = [
  ["@xterm/xterm/lib/xterm.js", "xterm/xterm.js"],
  ["@xterm/xterm/css/xterm.css", "xterm/xterm.css"],
  ["@xterm/addon-fit/lib/addon-fit.js", "xterm/addon-fit.js"],
  // The panel's typefaces (SIL Open Font License, see fonts/LICENSE.txt).
  ["geist/dist/fonts/geist-sans/Geist-Regular.woff2", "fonts/Geist-Regular.woff2"],
  ["geist/dist/fonts/geist-sans/Geist-Medium.woff2", "fonts/Geist-Medium.woff2"],
  ["geist/dist/fonts/geist-mono/GeistMono-Regular.woff2", "fonts/GeistMono-Regular.woff2"],
  ["geist/dist/fonts/geist-mono/GeistMono-Medium.woff2", "fonts/GeistMono-Medium.woff2"],
  ["geist/LICENSE.txt", "fonts/LICENSE.txt"],
];
mkdirSync(join(vendor, "xterm"), { recursive: true });
mkdirSync(join(vendor, "fonts"), { recursive: true });
// The repo is "type": "module"; the panel loads these UMD files with CEP's require(), so this folder is CommonJS.
writeFileSync(join(root, "panel", "vendor", "package.json"), JSON.stringify({ type: "commonjs" }) + "\n");
let n = 0;
for (const [src, dest] of files) {
  const from = join(root, "node_modules", src);
  if (!existsSync(from)) { console.warn(`vendor: ${src} missing (npm install first); keeping the existing copy`); continue; }
  copyFileSync(from, join(vendor, dest));
  n++;
}
const pre = join(root, "node_modules", "node-pty", "prebuilds");
if (existsSync(pre)) for (const d of readdirSync(pre)) { const h = join(pre, d, "spawn-helper"); if (existsSync(h)) chmodSync(h, 0o755); }
console.log(`vendor: ${n} file(s) -> panel/vendor`);
