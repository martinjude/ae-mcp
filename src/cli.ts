import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { call, connection, quietPresence, writeInstallInfo } from "./bridge.js";
import { addComment, changeComment, type CommentTarget, loadComments, type ProjectRef, storeLocation, updateComments } from "./comments-store.js";
import { claudeStatus, linkClaude, resolveBin, unlinkClaude } from "./clients.js";
import { getEngine } from "./engine.js";
import { runLaunch, writeReadonlyTools } from "./launch.js";
import { primeAutomation, reviveProblem } from "./revive.js";
import { asciiJson, cepPanelDir, EXTENSION_ID, manifestVersion, packageRoot, panelFile, panelVersionOf, paths, SERVER_NAME, SERVER_VERSION, serverSpec, writeConfig } from "./paths.js";
import {
  applyPermissionMode, BRIEF_SECTIONS, type Brief, defaultPermissionMode, ensureContext, isPermissionMode, isProjectDir, PERMISSION_HELP,
  PERMISSION_MODES, type ProjectTarget, readBrief, readPermissionMode, renderBrief, targetForAep, targetForDir, writeBrief, briefText,
  type Note, parseNotes, readNotesIn, snapshotSections, writeNotes,
} from "./project-context.js";
import { allSkills, createUserSkill, readProjectSettings, setSkillEnabled, syncSkills } from "./skills.js";
import { allTools } from "./tools/index.js";
import { ensureSprites } from "./sprites.js";
import { BAD, DOT, OK } from "./term.js";

const PANEL_NAME = basename(panelFile);

interface AEInstall {
  name: string;
  panelsDir: string;
}

/** Every After Effects install on this machine, including versions newer than this tool. */
export function findAEInstalls(): AEInstall[] {
  const out: AEInstall[] = [];
  const add = (base: string, sub: string[]) => {
    if (!existsSync(base)) return;
    for (const d of readdirSync(base)) {
      if (!/^Adobe After Effects/i.test(d)) continue;
      const scripts = join(base, d, ...sub);
      if (existsSync(join(base, d))) out.push({ name: d, panelsDir: join(scripts, "ScriptUI Panels") });
    }
  };
  if (process.platform === "darwin") add("/Applications", ["Scripts"]);
  else if (process.platform === "win32") {
    for (const pf of [process.env["ProgramFiles"], process.env["ProgramW6432"]].filter(Boolean) as string[]) add(join(pf, "Adobe"), ["Support Files", "Scripts"]);
  }
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.panelsDir) ? false : (seen.add(i.panelsDir), true)));
}


/* ------------------------------------------------------------------ CEP panel (the main panel since 0.5) */

/** CEP runtimes to enable unsigned panels for (After Effects 2022-2026 use CSXS 11-12; later ones covered ahead of time). */
const CSXS_VERSIONS = [9, 10, 11, 12, 13, 14, 15, 16];

function extensionsDir(): string {
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "Adobe", "CEP", "extensions");
  return join(homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions");
}
const cepInstalledPath = () => join(extensionsDir(), EXTENSION_ID);
const bundledCepVersion = () => { try { return manifestVersion(readFileSync(join(cepPanelDir, "CSXS", "manifest.xml"), "utf8")); } catch { return null; } };

interface CepInstalled { mode: "link" | "copy"; version: string | null; target: string | null; targetExists: boolean; pointsHere: boolean }

function cepInstalledInfo(): CepInstalled | null {
  const p = cepInstalledPath();
  let st;
  try { st = lstatSync(p); } catch { return null; }
  const link = st.isSymbolicLink();
  let target: string | null = null, targetExists = !link;
  if (link) {
    try { target = realpathSync(p); targetExists = true; } catch { target = readlinkSync(p); targetExists = false; }
  }
  let version: string | null = null;
  try { version = manifestVersion(readFileSync(join(p, "CSXS", "manifest.xml"), "utf8")); } catch { /* broken */ }
  let here = false;
  try { here = !!target && targetExists && target === realpathSync(cepPanelDir); } catch { /* ignore */ }
  return { mode: link ? "link" : "copy", version, target, targetExists, pointsHere: here };
}

function debugModeStatus(): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const v of CSXS_VERSIONS) {
    try {
      const value = process.platform === "win32"
        ? execFileSync("reg", ["query", `HKCU\\Software\\Adobe\\CSXS.${v}`, "/v", "PlayerDebugMode"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        : execFileSync("defaults", ["read", `com.adobe.CSXS.${v}`, "PlayerDebugMode"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      out[v] = /\b1\s*$/.test(value.trim());
    } catch {
      out[v] = false;
    }
  }
  return out;
}

function enableDebugMode(): string[] {
  const failed: string[] = [];
  for (const v of CSXS_VERSIONS) {
    try {
      if (process.platform === "win32") execFileSync("reg", ["add", `HKCU\\Software\\Adobe\\CSXS.${v}`, "/v", "PlayerDebugMode", "/t", "REG_SZ", "/d", "1", "/f"], { stdio: "ignore" });
      else execFileSync("defaults", ["write", `com.adobe.CSXS.${v}`, "PlayerDebugMode", "1"], { stdio: "ignore" });
    } catch {
      failed.push(`CSXS.${v}`);
    }
  }
  return failed;
}

/** node-pty ships its macOS helper without the execute bit; the panel's terminal needs it. */
function fixPtyHelper(): boolean {
  const base = join(packageRoot, "node_modules", "node-pty", "prebuilds");
  let ok = true;
  try {
    for (const d of readdirSync(base)) {
      const helper = join(base, d, "spawn-helper");
      if (existsSync(helper)) try { chmodSync(helper, 0o755); } catch { ok = false; }
    }
  } catch { /* not installed (other platforms) */ }
  return ok;
}

function ptyLoads(): string | null {
  try {
    execFileSync(process.execPath, ["-e", "require('node-pty')"], { cwd: packageRoot, stdio: ["ignore", "ignore", "pipe"], timeout: 10_000 });
    return null;
  } catch (e: any) {
    return String(e?.stderr ?? e?.message ?? e).trim().split("\n").slice(-1)[0] || "failed to load";
  }
}

function installCep(copy: boolean): boolean {
  const dest = cepInstalledPath();
  const before = cepInstalledInfo();
  const bundled = bundledCepVersion();
  mkdirSync(extensionsDir(), { recursive: true });
  if (before) {
    if (before.mode === "copy") {
      const mf = join(dest, "CSXS", "manifest.xml");
      if (!existsSync(mf) || !readFileSync(mf, "utf8").includes(EXTENSION_ID)) {
        console.log(`  ${BAD} ${dest} exists and is not this extension; remove it first.`);
        return false;
      }
    }
    rmSync(dest, { recursive: true, force: true });
  }
  if (copy) {
    cpSync(cepPanelDir, dest, { recursive: true });
    console.log(`  ${OK} AE MCP panel v${bundled} copied to ${dest} (re-run install after updating ae-mcp)`);
  } else {
    symlinkSync(cepPanelDir, dest, process.platform === "win32" ? "junction" : "dir");
    console.log(`  ${OK} AE MCP panel v${bundled} linked: ${dest} -> ${cepPanelDir}`);
  }
  if (before?.mode === "link" && !before.targetExists) console.log(`    repaired: it pointed to ${before.target}, which no longer exists`);
  else if (before?.version && before.version !== bundled) console.log(`    updated from v${before.version}`);
  const failed = enableDebugMode();
  console.log(failed.length ? `  ${BAD} Could not enable unsigned panels for ${failed.join(", ")}` : `  ${OK} Unsigned panels enabled (PlayerDebugMode=1 for CSXS ${CSXS_VERSIONS[0]}-${CSXS_VERSIONS[CSXS_VERSIONS.length - 1]})`);
  const ptyOk = fixPtyHelper() && !ptyLoads();
  console.log(ptyOk ? `  ${OK} Embedded Claude terminal ready (node-pty)` : `  ${DOT} node-pty didn't load: the Claude tab falls back to python3`);
  return true;
}

function installedPanelVersion(dir: string): string | null {
  const f = join(dir, PANEL_NAME);
  return existsSync(f) ? panelVersionOf(readFileSync(f, "utf8")) : null;
}

export function clientConfig(): string {
  const { command, args } = serverSpec();
  return [
    "Claude Code (all folders):",
    `  ae-mcp link      # or: claude mcp add --scope user ${SERVER_NAME} -- "${command}" "${args[0]}"`,
    `  ae-mcp claude    # start Claude Code here with After Effects connected`,
    "",
    "Claude Desktop (Settings > Developer > Edit Config, claude_desktop_config.json):",
    JSON.stringify({ mcpServers: { [SERVER_NAME]: { command, args } } }, null, 2)
      .split("\n")
      .map((l) => "  " + l)
      .join("\n"),
    "",
    `Other MCP clients: stdio server, command above. Ready-made config: ${paths.mcpConfig}`,
    "Optional env vars: AEMCP_DISABLE=scripting,render (hide tool groups), AEMCP_READONLY=1 (inspection tools only),",
    "AEMCP_PROJECT_CONTEXT=0 (don't create .claude folders next to projects).",
  ].join("\n");
}

/** The legacy ScriptUI panel: copied into every After Effects (`install --scriptui`). */
function installScriptUI(args: string[]) {
  const bundled = panelVersionOf(readFileSync(panelFile, "utf8"));
  const dirFlag = args.indexOf("--dir");
  const targets: AEInstall[] = dirFlag >= 0 && args[dirFlag + 1] ? [{ name: "custom", panelsDir: args[dirFlag + 1] }] : findAEInstalls();
  console.log(`  Legacy ScriptUI panel (v${bundled}):`);
  if (!targets.length) console.log("  No After Effects installation found. Use --dir \"<After Effects>/Scripts/ScriptUI Panels\".");
  const denied: AEInstall[] = [];
  for (const t of targets) {
    const current = installedPanelVersion(t.panelsDir);
    try {
      mkdirSync(t.panelsDir, { recursive: true });
      copyFileSync(panelFile, join(t.panelsDir, PANEL_NAME));
      console.log(`  ${OK} ${t.name}${current ? (current === bundled ? " (reinstalled)" : ` (updated from v${current})`) : ""}`);
    } catch (e: any) {
      if (e?.code === "EACCES" || e?.code === "EPERM") { denied.push(t); console.log(`  ${BAD} ${t.name}: permission denied`); }
      else console.log(`  ${BAD} ${t.name}: ${e?.message ?? e}`);
    }
  }
  if (denied.length && process.platform === "darwin") for (const t of denied) console.log(`  sudo cp "${panelFile}" "${t.panelsDir}/"`);
}

/** The ScriptUI panel and the CEP panel would both serve the bridge: remove our old ScriptUI copies. */
function removeScriptUI() {
  for (const t of findAEInstalls()) {
    const f = join(t.panelsDir, PANEL_NAME);
    if (!existsSync(f)) continue;
    try {
      unlinkSync(f);
      console.log(`  ${OK} Removed the old ScriptUI panel from ${t.name} (the AE MCP panel replaces it; \`ae-mcp install --scriptui\` puts it back)`);
    } catch (e: any) {
      console.log(`  ${DOT} The old ScriptUI panel is still in ${t.name}; close it in After Effects, or remove it: sudo rm "${f}"`);
    }
  }
}

function cmdInstall(args: string[]) {
  writeInstallInfo();
  writeReadonlyTools();
  getEngine();
  try { ensureSprites(); } catch { /* optional */ }
  console.log(`ae-mcp ${SERVER_VERSION} - installing the AE MCP panel\n`);
  if (args.includes("--scriptui")) {
    installScriptUI(args);
    return;
  }
  if (!installCep(args.includes("--copy"))) { process.exitCode = 1; return; }
  removeScriptUI();
  const installs = findAEInstalls();
  console.log(installs.length ? `  ${OK} Works with: ${installs.map((i) => i.name).join(", ")} (and future versions)` : `  ${DOT} No After Effects found in the default location (the panel still installs for any version).`);
}

const NEXT_STEPS = [
  "  1. Restart After Effects (it only looks for new panels at launch).",
  "  2. Open Window > Extensions > AE MCP and dock it anywhere.",
  "  3. Click \"Claude in the panel\" (MCP tab) or open the Claude tab: Claude Code starts with After Effects connected.",
  "     Or in a terminal: `ae-mcp claude`.",
];

function scriptingPrefStatus(): string {
  const base = process.platform === "darwin" ? join(homedir(), "Library", "Preferences", "Adobe", "After Effects") : join(process.env.APPDATA ?? "", "Adobe", "After Effects");
  if (!existsSync(base)) return "unknown (no preferences folder found)";
  const versions = readdirSync(base).filter((d) => /^\d+(\.\d+)?$/.test(d)).sort((a, b) => parseFloat(b) - parseFloat(a));
  for (const v of versions) {
    for (const f of readdirSync(join(base, v)).filter((f) => f.endsWith(".txt"))) {
      const txt = readFileSync(join(base, v, f), "latin1");
      const m = txt.match(/"Pref_SCRIPTING_FILE_NETWORK_SECURITY"\s*=\s*"?(\d)/);
      if (m) return m[1] === "1" ? `enabled (AE ${v})` : `DISABLED (AE ${v}) - enable it in Preferences > Scripting & Expressions`;
    }
  }
  return "unknown (not set yet; enable it in Preferences > Scripting & Expressions)";
}

type Line = (ok: boolean | null, label: string, detail: string) => void;
const line: Line = (ok, label, detail) => console.log(`  ${ok === null ? DOT : ok ? OK : BAD} ${label}: ${detail}`);

function claudeLines() {
  const st = claudeStatus();
  line(!!st.bin, "Claude Code", st.bin ?? "not found (npm install -g @anthropic-ai/claude-code)");
  if (!st.bin) return;
  if (!st.user) line(false, "Linked", "not registered for all folders - run `ae-mcp link`");
  else if (!st.user.nodeExists) line(false, "Linked", `user scope, but its Node (${st.user.entry.command}) no longer exists - run \`ae-mcp link\``);
  else if (!st.user.current) line(null, "Linked", `user scope, pointing to another build (${st.user.entry.args?.[0]}) - run \`ae-mcp link\` to use this one`);
  else line(true, "Linked", "user scope (every folder)");
  const dupes = st.locals.filter((l) => l.aeMcp).length;
  if (dupes) line(null, "Per-folder duplicates", `${dupes} - \`ae-mcp link\` removes them`);
}

function cmdDoctor() {
  const engine = getEngine();
  const conn = connection();
  console.log(`ae-mcp ${SERVER_VERSION} doctor\n`);
  line(true, "Node", process.version);
  line(true, "Bridge folder", paths.bridge);
  line(true, "Engine", `${engine.version} (hot-loaded by the panel)`);
  const onPath = resolveBin("ae-mcp");
  line(onPath ? true : null, "ae-mcp command", onPath ?? "not on PATH (optional: run `npm link` in the ae-mcp folder)");
  const installs = findAEInstalls();
  if (!installs.length) line(false, "After Effects", "no installation found");
  else line(true, "After Effects", installs.map((i) => i.name).join(", "));
  const cep = cepInstalledInfo();
  const bundledCep = bundledCepVersion();
  if (!cep) line(false, "AE MCP panel", "not installed (run `ae-mcp install`)");
  else if (cep.mode === "link" && !cep.targetExists) line(false, "AE MCP panel", `broken link to ${cep.target} (run \`ae-mcp install\`)`);
  else line(cep.version === bundledCep, "AE MCP panel", `v${cep.version} (${cep.mode === "link" ? (cep.pointsHere ? "linked to this folder" : `linked to ${cep.target}`) : "copied"})${cep.version !== bundledCep ? ` - bundled v${bundledCep}: run \`ae-mcp install\`` : ""}`);
  const dbg = debugModeStatus();
  const missing = CSXS_VERSIONS.filter((v) => !dbg[v]);
  line(!missing.includes(11) && !missing.includes(12), "Unsigned panels (PlayerDebugMode)", missing.length ? `off for CSXS ${missing.join(", ")} (run \`ae-mcp install\`)` : "on");
  const pty = ptyLoads();
  line(pty ? null : true, "Claude terminal", pty ? `node-pty doesn't load (${pty}); the panel falls back to python3` : "node-pty OK");
  for (const i of installs) {
    const v = installedPanelVersion(i.panelsDir);
    if (v) line(null, `${i.name} (legacy)`, `ScriptUI panel v${v} is installed too; \`ae-mcp install\` removes it`);
  }
  const pref = scriptingPrefStatus();
  line(pref.startsWith("enabled") ? true : pref.startsWith("DISABLED") ? false : null, "Scripting file/network access", pref + " (only the legacy ScriptUI panel needs it)");
  line(conn.state === "connected" || conn.state === "busy", "Bridge", `${conn.state} - ${conn.message}${conn.fix ? `\n      fix: ${conn.fix}` : ""}`);
  const blocked = reviveProblem();
  if ((process.platform === "darwin" || process.platform === "win32") && conn.panel?.host !== "cep") {
    line(blocked ? false : true, "Auto-resume after saves", blocked ?? (process.platform === "darwin" ? "AppleScript DoScriptFile (macOS asks once to let your terminal control After Effects)" : "AfterFX.exe -r"));
  }
  if (conn.panel) line(null, "Panel", `${conn.panel.host === "cep" ? "AE MCP" : "ScriptUI"} v${conn.panel.panelVersion} in AE ${conn.panel.aeVersion}, project "${conn.panel.project}", ${conn.panel.processed} commands handled`);
  try {
    const errs = readFileSync(paths.panelErrors, "utf8").trim().split("\n").slice(-3);
    if (errs[0]) line(null, "Recent panel errors", "\n      " + errs.join("\n      "));
  } catch { /* none */ }
  claudeLines();
}

async function cmdAllowResume() {
  console.log(`${DOT} After Effects pauses script panels while it saves or shows a dialog; ae-mcp resumes the bridge through AppleScript.`);
  console.log(`${DOT} macOS may ask to let this terminal control After Effects: click OK.`);
  const r = await primeAutomation();
  console.log(`${r.ok ? OK : BAD} ${r.message}`);
  if (!r.ok) process.exitCode = 1;
}

async function cmdSetup(args: string[]) {
  cmdInstall(args);
  console.log("");
  linkClaude({ dryRun: args.includes("--dry-run") });
  if (process.platform === "darwin" && !args.includes("--dry-run") && args.includes("--scriptui")) {
    console.log("");
    await cmdAllowResume();
    process.exitCode = 0; // optional step: don't fail setup when After Effects isn't running
  }
  if (!resolveBin("ae-mcp")) console.log("\nTip: run `npm link` in this folder to get the `ae-mcp` command everywhere (e.g. `ae-mcp claude`).");
  console.log("\nNext:");
  console.log(NEXT_STEPS.join("\n"));
}

function cmdLink(args: string[], unlink: boolean) {
  const target = args.find((a) => !a.startsWith("-")) ?? "claude";
  if (target !== "claude" && target !== "all") {
    console.error(`Unknown client "${target}". Supported: claude. For other clients see \`ae-mcp config\`.`);
    process.exitCode = 2;
    return;
  }
  writeInstallInfo();
  const ok = unlink ? unlinkClaude({ dryRun: args.includes("--dry-run") }) : linkClaude({ dryRun: args.includes("--dry-run") });
  if (!ok) process.exitCode = 1;
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Project from --aep / --dir, else the current folder when it is a project folder. */
function projectTarget(args: string[]): ProjectTarget | null {
  const aep = flag(args, "--aep"), dir = flag(args, "--dir");
  if (aep) return targetForAep(aep);
  if (dir) return targetForDir(dir);
  return isProjectDir(process.cwd()) ? targetForDir(process.cwd()) : null;
}

const NO_PROJECT = "No project: pass --aep <file.aep> or --dir <project folder>, or run this in the project's folder.";

function cmdPermissions(args: string[]) {
  const modeArg = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "--aep" && args[i - 1] !== "--dir");
  const modes = PERMISSION_MODES.map((m) => `  ${m.padEnd(9)} ${PERMISSION_HELP[m]}`).join("\n");
  if (modeArg && !isPermissionMode(modeArg)) {
    console.error(`${BAD} Unknown mode "${modeArg}". Modes:\n${modes}`);
    process.exitCode = 2;
    return;
  }
  const mode = isPermissionMode(modeArg) ? modeArg : undefined;
  const json = args.includes("--json");
  if (args.includes("--default")) {
    if (mode) writeConfig({ permissions: mode });
    if (json) console.log(asciiJson({ mode: defaultPermissionMode(), default: true }));
    else console.log(`${OK} Default permissions (new and unsaved projects): ${defaultPermissionMode()} - ${PERMISSION_HELP[defaultPermissionMode()]}`);
    return;
  }
  const t = projectTarget(args);
  if (!t) {
    if (mode) { console.error(`${BAD} ${NO_PROJECT} Or use --default.`); process.exitCode = 2; return; }
    console.log(`Default permissions: ${defaultPermissionMode()}\n\nModes:\n${modes}\n\nSet one: ae-mcp permissions <mode> [--aep FILE | --dir DIR | --default]`);
    return;
  }
  if (mode) {
    try {
      if (!ensureContext(t)) throw new Error("project context files are turned off (projectContext: false / AEMCP_PROJECT_CONTEXT=0)");
      applyPermissionMode(t.dir, mode);
    } catch (e: any) {
      console.error(`${BAD} Could not update ${t.dir}/.claude/settings.json: ${e?.message ?? e}`);
      process.exitCode = 1;
      return;
    }
  }
  const cur = readPermissionMode(t.dir);
  const shown = cur ?? defaultPermissionMode();
  if (json) { console.log(asciiJson({ mode: shown, default: !cur, project: t.dir })); return; }
  if (!mode) console.log(`Modes:\n${modes}\n`);
  console.log(`${OK} Permissions for ${t.title}: ${shown}${cur ? "" : " (default)"} - ${PERMISSION_HELP[shown]}`);
}

const BRIEF_HINTS: Record<string, string> = {
  style: "Visual style, mood, references, what it should feel like.",
  rhythm: "Pacing, cutting on beats, typical animation lengths, easing feel.",
  brand: "Colors, fonts, logo rules.",
  audience: "Who it is for and the tone of voice.",
  delivery: "Formats, sizes, frame rate, durations, safe areas, captions.",
  instructions: "Do's and don'ts, naming, how you like to work.",
};

function cmdBrief(args: string[]) {
  const t = projectTarget(args);
  if (!t) { console.error(`${BAD} ${NO_PROJECT}`); process.exitCode = 2; return; }
  const patch: Brief = {};
  const file = flag(args, "--set-file");
  try {
    if (file) Object.assign(patch, JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
    args.forEach((a, i) => {
      if (a !== "--set") return;
      const m = String(args[i + 1] ?? "").match(/^([a-z]+)=([\s\S]*)$/);
      if (!m) throw new Error(`--set needs key=value, keys: ${BRIEF_SECTIONS.map((s) => s.key).join(", ")}, bpm`);
      (patch as any)[m[1]] = m[2];
    });
    const known = new Set<string>([...BRIEF_SECTIONS.map((s) => s.key as string), "bpm", "intro", "extra"]);
    for (const k of Object.keys(patch)) if (!known.has(k)) throw new Error(`unknown brief field "${k}" (fields: ${[...known].join(", ")})`);
    if (Object.keys(patch).length) writeBrief(t, patch, args.includes("--replace"));
  } catch (e: any) {
    console.error(`${BAD} ${e?.message ?? e}`);
    process.exitCode = 1;
    return;
  }
  const b = readBrief(t.dir);
  // The panels read the fields by key; the CEP panel also uses the file and the sections.
  if (args.includes("--json")) console.log(asciiJson({ ...b, _file: join(t.dir, ".claude", "CLAUDE.md"), _sections: BRIEF_SECTIONS.map((x) => ({ key: x.key, heading: x.heading, hint: BRIEF_HINTS[x.key as string] ?? "" })) }));
  else if (Object.keys(patch).length) console.log(`${OK} Brief saved in ${t.dir}/.claude/CLAUDE.md`);
  else console.log(renderBrief(b));
}

/** The project notes (dated bullets in CLAUDE.md) and the generated snapshot; --set-file replaces the bullets. */
function cmdNotes(args: string[]) {
  const t = projectTarget(args);
  if (!t) { console.error(`${BAD} ${NO_PROJECT}`); process.exitCode = 2; return; }
  const file = flag(args, "--set-file"), add = flag(args, "--add");
  try {
    if (file) {
      const list = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
      if (!Array.isArray(list)) throw new Error("--set-file needs a JSON array of {date, text}");
      writeNotes(t, list as Note[]);
    } else if (add) {
      writeNotes(t, [...parseNotes(readNotesIn(t.dir, true)), { date: null, text: add }]);
    }
  } catch (e: any) {
    console.error(`${BAD} ${e?.message ?? e}`);
    process.exitCode = 1;
    return;
  }
  const notes = parseNotes(readNotesIn(t.dir, true));
  if (args.includes("--json")) console.log(asciiJson({ _file: join(t.dir, ".claude", "CLAUDE.md"), notes, snapshot: snapshotSections(t.dir) }));
  else if (file || add) console.log(`${OK} Notes saved in ${t.dir}/.claude/CLAUDE.md`);
  else console.log(notes.length ? notes.map((n) => `- ${n.date ? `${n.date}: ` : ""}${n.text}`).join("\n") : "No notes yet.");
}

/* ------------------------------------------------------------------ panel commands (JSON) */

/** What the panel shows for a project: folder, permissions, skills, brief. */
function cmdInfo(args: string[]) {
  const t = projectTarget(args);
  const mode = (t && readPermissionMode(t.dir)) || defaultPermissionMode();
  const off = new Set(t ? readProjectSettings(t.dir).disabledSkills ?? [] : []);
  console.log(asciiJson({
    version: SERVER_VERSION,
    project: t ? { dir: t.dir, title: t.title } : null,
    permissions: { mode, default: !(t && readPermissionMode(t.dir)), modes: PERMISSION_MODES, help: PERMISSION_HELP },
    briefFilled: t ? !!briefText(t.dir) : false,
    skills: allSkills().map((x) => ({ name: x.name, source: x.source, available: x.available, enabled: !off.has(x.name) })),
  }));
}

function cmdTools() {
  console.log(asciiJson(allTools.map((t) => ({ name: t.name, title: t.title, category: t.category, readOnly: !!t.readOnly, description: t.description }))));
}

function cmdSkills(args: string[]) {
  const [sub = "list", name] = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "--aep" && args[i - 1] !== "--dir");
  const json = args.includes("--json");
  const t = projectTarget(args);
  const out = (o: unknown, text: string) => console.log(json ? asciiJson(o) : text);
  try {
    if (sub === "list") {
      const off = new Set(t ? readProjectSettings(t.dir).disabledSkills ?? [] : []);
      const skills = allSkills().map((x) => ({
        name: x.name, description: x.description, source: x.source, file: x.file, available: x.available,
        missing: x.available ? undefined : x.requires, enabled: !off.has(x.name),
      }));
      out({ project: t?.dir ?? null, userSkills: paths.userSkills, skills },
        skills.map((x) => `${x.available ? (x.enabled ? OK : DOT) : BAD} ${x.name.padEnd(20)} ${x.source.padEnd(7)} ${x.description.slice(0, 90)}${x.available ? "" : ` (needs ${x.missing!.join(" or ")})`}`).join("\n") +
        `\n\nYour skills: ${paths.userSkills}`);
      return;
    }
    if (sub === "new") {
      if (!name) throw new Error("ae-mcp skills new <name>");
      const file = createUserSkill(name);
      if (t) syncSkills(t.dir, []);
      out({ file }, `${OK} Created ${file}`);
      return;
    }
    if (sub === "enable" || sub === "disable") {
      if (!name) throw new Error(`ae-mcp skills ${sub} <name> --aep FILE`);
      if (!t) throw new Error(NO_PROJECT);
      if (!allSkills().some((x) => x.name === name)) throw new Error(`No skill named ${name}.`);
      setSkillEnabled(t.dir, name, sub === "enable");
      out({ name, enabled: sub === "enable" }, `${OK} ${name} ${sub}d for ${t.title}`);
      return;
    }
    throw new Error(`Unknown skills command "${sub}". Use: list, new <name>, enable <name>, disable <name>.`);
  } catch (e: any) {
    if (json) console.log(asciiJson({ error: e?.message ?? String(e) }));
    else console.error(`${BAD} ${e?.message ?? e}`);
    process.exitCode = 1;
  }
}

/** `ae-mcp comments <target|add|list|reply|edit|resolve|reopen|delete|focus>`, used by the panel. */
async function cmdComments(args: string[]) {
  const pos = args.filter((a, i) => !a.startsWith("--") && !["--aep", "--text", "--target-file"].includes(args[i - 1]));
  const [sub = "list", ref] = pos;
  const json = args.includes("--json");
  quietPresence();
  const project = async (): Promise<ProjectRef> => {
    const aep = flag(args, "--aep");
    if (aep) return { name: basename(aep), path: aep };
    const p = await call<{ name: string | null; path: string | null }>("project_info", {}, { timeoutMs: 10_000 });
    return { name: p?.name ?? "Untitled Project", path: p?.path ?? null };
  };
  const done = (result: unknown, text: string) => console.log(json ? asciiJson({ ok: true, result }) : text);
  try {
    if (sub === "target") {
      const tgt = await call<CommentTarget>("comment_target", {}, { timeoutMs: 15_000 });
      done(tgt, `${tgt.kind}: ${tgt.label}`);
      return;
    }
    const p = await project();
    switch (sub) {
      case "list": {
        const pc = loadComments(p);
        done({ file: storeLocation(p).file, ...pc }, pc.comments.map((c) => `#${c.n} [${c.status}] ${c.target?.label}: ${c.text}`).join("\n") || "No comments.");
        return;
      }
      case "add": {
        const text = flag(args, "--text");
        if (!text?.trim()) throw new Error("Write the comment: --text \"...\"");
        const tf = flag(args, "--target-file");
        let target: CommentTarget;
        if (tf) {
          target = JSON.parse(readFileSync(tf, "utf8"));
          try { unlinkSync(tf); } catch { /* ignore */ }
        } else target = await call<CommentTarget>("comment_target", {}, { timeoutMs: 15_000 });
        const r = addComment(p, text, target);
        done(r, `${OK} Comment #${r.comment.n} on ${target.label}`);
        return;
      }
      case "reply":
      case "edit": {
        const text = flag(args, "--text");
        if (!text?.trim()) throw new Error("--text is required");
        const c = changeComment(p, ref, (c) => {
          if (sub === "edit") c.text = text.trim();
          else c.replies.push({ author: "user", text: text.trim(), time: new Date().toISOString() });
        });
        done({ comment: c }, `${OK} #${c.n} updated`);
        return;
      }
      case "resolve":
      case "reopen": {
        const c = changeComment(p, ref, (c) => {
          c.status = sub === "resolve" ? "resolved" : "open";
          if (sub === "resolve") c.resolvedAt = new Date().toISOString();
          else delete c.resolvedAt;
        });
        done({ comment: c }, `${OK} #${c.n} ${c.status}`);
        return;
      }
      case "delete": {
        const r = updateComments(p, (pc) => {
          const before = pc.comments.length;
          const s = String(ref ?? "").replace(/^#/, "");
          pc.comments = pc.comments.filter((c) => c.id !== s && String(c.n) !== s);
          if (pc.comments.length === before) throw new Error(`No comment ${ref}.`);
          return true;
        });
        done({ deleted: ref, file: r.file }, `${OK} Deleted #${String(ref).replace(/^#/, "")}`);
        return;
      }
      case "focus": {
        const c = loadComments(p).comments.find((x) => x.id === ref || String(x.n) === String(ref).replace(/^#/, ""));
        if (!c) throw new Error(`No comment ${ref}.`);
        const r = await call("comment_focus", { target: c.target }, { timeoutMs: 15_000 });
        done(r, `${OK} Showing #${c.n}`);
        return;
      }
      default:
        throw new Error(`Unknown comments command "${sub}". Use: target, add, list, reply, edit, resolve, reopen, delete, focus.`);
    }
  } catch (e: any) {
    const err = { message: e?.message ?? String(e), hint: e?.hint };
    if (json) console.log(asciiJson({ ok: false, error: err }));
    else console.error(`${BAD} ${err.message}${err.hint ? `\n  ${err.hint}` : ""}`);
    process.exitCode = 1;
  }
}

/** Shown when someone runs `ae-mcp` by hand: the bare command is the stdio server and would just wait. */
function interactiveHint() {
  const conn = connection();
  const st = claudeStatus();
  console.log(`ae-mcp ${SERVER_VERSION} - MCP server for Adobe After Effects\n`);
  line(conn.state === "connected" || conn.state === "busy", "After Effects", `${conn.message}${conn.fix ? ` ${conn.fix}` : ""}`);
  line(!!st.user, "Claude Code", st.bin ? (st.user ? "linked for all folders" : "not linked yet - run `ae-mcp link`") : "not installed");
  console.log(`
This command is the MCP server that clients start in the background; it doesn't do anything on its own.
  ae-mcp claude     start Claude Code here with After Effects connected
  ae-mcp help       all commands
  ae-mcp serve      run the server in this terminal anyway (stdio)`);
}

export const HELP = `ae-mcp ${SERVER_VERSION} - MCP server for Adobe After Effects

Usage:
  ae-mcp setup         install the panel + register with Claude Code (one-time setup)
  ae-mcp claude [...]  start Claude Code in this folder with After Effects connected
                       (arguments after it go to claude, e.g. ae-mcp claude --continue)
  ae-mcp launch <claude|custom> [--cwd DIR] [--aep FILE] [--new-window] [--dry-run] [-- args]
                       start an assistant; --new-window opens a terminal window (used by the panel)
  ae-mcp permissions [ask|standard|all|yolo] [--aep FILE | --dir DIR | --default]
                       show or set what Claude Code may do without asking, per project
  ae-mcp brief [--aep FILE | --dir DIR] [--set key=value ...] [--json]
                       show or edit the project brief (style, rhythm, bpm, brand, audience, delivery,
                       instructions) that Claude reads from .claude/CLAUDE.md
  ae-mcp notes [--aep FILE | --dir DIR] [--add TEXT] [--json]
                       show or add the project notes (dated conventions in .claude/CLAUDE.md)
  ae-mcp link          register the server with Claude Code for every folder (user scope) and
                       remove per-folder duplicates;  ae-mcp unlink  removes it
  ae-mcp install       install/update the AE MCP panel (Window > Extensions > AE MCP); --copy copies
                       instead of linking; --scriptui installs the old ScriptUI panel instead
  ae-mcp comments [target|add|list|reply|resolve|reopen|delete|focus] [--aep FILE] [--text T] [--json]
                       the comments pinned on comps/layers for Claude (what the panel uses)
  ae-mcp skills [list|new <name>|enable <name>|disable <name>] [--aep FILE] [--json]
                       After Effects skills (bundled + yours in ${paths.userSkills})
  ae-mcp allow-resume  macOS: let ae-mcp resume the bridge after After Effects saves (asks for the
                       Automation permission once; setup does this too)
  ae-mcp doctor        diagnose the installation, the live connection and the Claude Code link
  ae-mcp config        print client configuration snippets
  ae-mcp serve         run the MCP server over stdio (what MCP clients launch; also the default)

Settings (optional): ${paths.config}
  {"terminal": "iTerm", "customCommand": "my-agent --mcp-config {mcpConfig}", "workingDir": "~/Motion",
   "projectContext": true, "permissions": "all"}`;

/** Handles CLI subcommands. Returns false when the process should run the MCP server. */
export async function runCli(argv: string[]): Promise<boolean> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case undefined:
      if (process.stdin.isTTY && process.stdout.isTTY) {
        interactiveHint();
        return true;
      }
      return false;
    case "serve":
      return false;
    case "setup":
      await cmdSetup(rest);
      return true;
    case "allow-resume":
      await cmdAllowResume();
      return true;
    case "install":
      cmdInstall(rest);
      console.log("\nNext:");
      console.log(NEXT_STEPS.join("\n"));
      return true;
    case "link":
    case "unlink":
      cmdLink(rest, cmd === "unlink");
      return true;
    case "launch":
      process.exitCode = await runLaunch(rest);
      return true;
    case "claude":
      process.exitCode = await runLaunch(["claude", ...(rest.length ? ["--", ...rest] : [])]);
      return true;
    case "doctor":
      cmdDoctor();
      return true;
    case "permissions":
      cmdPermissions(rest);
      return true;
    case "brief":
      cmdBrief(rest);
      return true;
    case "notes":
      cmdNotes(rest);
      return true;
    case "config":
      console.log(clientConfig());
      return true;
    case "info":
      cmdInfo(rest);
      return true;
    case "tools":
      cmdTools();
      return true;
    case "skills":
      cmdSkills(rest);
      return true;
    case "comments":
      await cmdComments(rest);
      return true;
    case "--version":
    case "-v":
      console.log(SERVER_VERSION);
      return true;
    case "--help":
    case "-h":
    case "help":
      console.log(HELP);
      return true;
    default:
      console.error(`Unknown command "${cmd}".\n\n${HELP}`);
      process.exitCode = 2;
      return true;
  }
}
