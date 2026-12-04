import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { call } from "./bridge.js";
import { readConfig, SERVER_NAME } from "./paths.js";

/*
 * Per-project context for models: a .claude folder next to a saved .aep with
 *   .claude/CLAUDE.md                     project memory: the user's brief, a generated snapshot,
 *                                         working rules and notes
 *   .claude/settings.json                 Claude Code permissions for this project (ask / standard / all / yolo)
 *   .claude/skills/<name>/SKILL.md        the cookbook and the enabled skills (src/skills.ts), loaded on demand
 *   .claude/comments.json                 the user's comments on comps/layers (src/comments-store.ts)
 * Generated parts are marked blocks (snapshot, brief) and the skill; everything else belongs to the
 * user (and the model) once created.
 */

const SNAP_BEGIN = "<!-- ae-mcp:begin snapshot";
const SNAP_END = "<!-- ae-mcp:end snapshot -->";
const BRIEF_BEGIN = "<!-- ae-mcp:begin brief";
const BRIEF_END = "<!-- ae-mcp:end brief -->";
const NOTES_HEADING = "## Notes";
/** Tools that keep asking for confirmation in the "standard" permission mode. */
export const RISKY_TOOLS = ["run_extendscript", "project_file"];

export function projectContextEnabled(): boolean {
  if (/^(0|false|no|off)$/i.test(process.env.AEMCP_PROJECT_CONTEXT ?? "")) return false;
  return readConfig().projectContext !== false;
}

/* ------------------------------------------------------------------ project folders */

export interface ProjectTarget {
  /** Folder that holds the .aep and gets the .claude folder. */
  dir: string;
  /** File name of the .aep (for the CLAUDE.md title). */
  title: string;
}

const okDir = (dir: string) => dir !== dirname(dir) && dir !== homedir(); // not the filesystem root or home

/** Folder that gets the .claude directory, or null when it shouldn't get one. */
export function projectDirFor(aepPath: string): string | null {
  if (!aepPath || !isAbsolute(aepPath) || !/\.aepx?$/i.test(aepPath)) return null;
  const dir = dirname(resolve(aepPath));
  return okDir(dir) ? dir : null;
}

export function targetForAep(aepPath: string): ProjectTarget | null {
  const dir = projectDirFor(aepPath);
  return dir ? { dir, title: basename(aepPath) } : null;
}

/** A project folder given directly (CLI --dir or the current folder): named after its .aep if there is one. */
export function targetForDir(dir: string): ProjectTarget | null {
  const d = resolve(dir);
  try { if (!statSync(d).isDirectory()) return null; } catch { return null; }
  if (!okDir(d)) return null;
  const aep = readdirSync(d).find((f) => /\.aepx?$/i.test(f));
  return { dir: d, title: aep ?? basename(d) };
}

/** True when the folder looks like an After Effects project folder (has an .aep or a .claude folder from ae-mcp). */
export function isProjectDir(dir: string): boolean {
  try { return readdirSync(dir).some((f) => /\.aepx?$/i.test(f)) || existsSync(join(dir, ".claude", "CLAUDE.md")); } catch { return false; }
}

/* ------------------------------------------------------------------ permissions */

export const PERMISSION_MODES = ["ask", "standard", "all", "yolo"] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export const PERMISSION_HELP: Record<PermissionMode, string> = {
  ask: "Claude Code asks before every After Effects tool.",
  standard: "After Effects tools run without asking, except run_extendscript and project_file (open/new/save as).",
  all: "Every After Effects tool runs without asking (default).",
  yolo: "Nothing asks: After Effects tools, shell commands and file edits all run without confirmation (bypassPermissions).",
};

const SERVER_RULE = `mcp__${SERVER_NAME}`;
const isAeRule = (r: unknown) => typeof r === "string" && (r === SERVER_RULE || r.startsWith(`${SERVER_RULE}__`));

export function isPermissionMode(v: unknown): v is PermissionMode {
  return typeof v === "string" && (PERMISSION_MODES as readonly string[]).includes(v);
}

/** Mode for projects that haven't chosen one, and for unsaved projects (config.json "permissions"). */
export function defaultPermissionMode(): PermissionMode {
  const p = readConfig().permissions;
  return isPermissionMode(p) ? p : "all";
}

function readSettings(file: string): any {
  if (!existsSync(file)) return null;
  const s = JSON.parse(readFileSync(file, "utf8"));
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error(`${file} is not a JSON object.`);
  return s;
}

function modeOf(s: any): PermissionMode | null {
  const p = s?.permissions;
  if (!p || typeof p !== "object") return null;
  if (p.defaultMode === "bypassPermissions") return "yolo";
  const allow: unknown[] = Array.isArray(p.allow) ? p.allow : [];
  const ask: unknown[] = Array.isArray(p.ask) ? p.ask : [];
  if (!allow.includes(SERVER_RULE) && !allow.includes(`${SERVER_RULE}__*`)) return [...allow, ...ask].some(isAeRule) ? "ask" : null;
  return ask.includes(`${SERVER_RULE}__run_extendscript`) ? "standard" : "all";
}

/** The project's mode from .claude/settings.json, or null when it hasn't been set (the default applies). */
export function readPermissionMode(dir: string): PermissionMode | null {
  try {
    const s = readSettings(join(dir, ".claude", "settings.json"));
    return s ? modeOf(s) : null;
  } catch {
    return null;
  }
}

/**
 * Write the mode into .claude/settings.json. Only after-effects rules (and defaultMode when it is
 * bypassPermissions) are touched; every other setting and rule is kept.
 */
export function applyPermissionMode(dir: string, mode: PermissionMode): string {
  const file = join(dir, ".claude", "settings.json");
  const s = readSettings(file) ?? {};
  const perms = s.permissions && typeof s.permissions === "object" ? s.permissions : (s.permissions = {});
  for (const k of ["allow", "ask"]) perms[k] = (Array.isArray(perms[k]) ? perms[k] : []).filter((r: unknown) => !isAeRule(r));
  if (mode !== "ask") perms.allow.push(SERVER_RULE);
  if (mode === "standard") perms.ask.push(...RISKY_TOOLS.map((t) => `${SERVER_RULE}__${t}`));
  if (mode === "yolo") perms.defaultMode = "bypassPermissions";
  else if (perms.defaultMode === "bypassPermissions") delete perms.defaultMode;
  // "ask" must still be recognizable as a choice: keep an explicit ask rule for the server.
  if (mode === "ask") perms.ask.push(SERVER_RULE);
  for (const k of ["allow", "ask"]) if (!perms[k].length) delete perms[k];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(s, null, 2) + "\n", "utf8");
  return file;
}

/* ------------------------------------------------------------------ brief */

export interface Brief {
  intro?: string;
  style?: string;
  rhythm?: string;
  bpm?: number | string;
  brand?: string;
  audience?: string;
  delivery?: string;
  instructions?: string;
  /** Sections the user added by hand, kept as written. */
  extra?: Record<string, string>;
}

export const BRIEF_SECTIONS: { key: keyof Brief; heading: string; aliases: string[] }[] = [
  { key: "style", heading: "Style & look", aliases: ["style", "look", "styleandlook", "visualstyle"] },
  { key: "rhythm", heading: "Rhythm & timing", aliases: ["rhythm", "timing", "rhythmandtiming", "pacing", "tempo"] },
  { key: "brand", heading: "Brand", aliases: ["brand", "brandguidelines", "colorsandfonts"] },
  { key: "audience", heading: "Audience & tone", aliases: ["audience", "tone", "audienceandtone"] },
  { key: "delivery", heading: "Delivery", aliases: ["delivery", "deliverables", "formats", "specs"] },
  { key: "instructions", heading: "Instructions for Claude", aliases: ["instructions", "instructionsforclaude", "rules", "dosanddonts"] },
];
const normHead = (h: string) => h.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
const PLACEHOLDER = "_Not written yet. Describe the style, rhythm, brand and anything Claude should know: in the AE panel (Brief...), with `ae-mcp brief`, or by telling Claude (it saves it with project_notes set_brief)._";

const round3 = (n: number) => Math.round(n * 1000) / 1000;
function bpmOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
  return isFinite(n) && n > 0 && n < 1000 ? n : null;
}

export function renderBrief(b: Brief): string {
  const parts: string[] = [];
  if (b.intro?.trim()) parts.push(b.intro.trim());
  for (const sec of BRIEF_SECTIONS) {
    let body = String(b[sec.key] ?? "").trim();
    if (sec.key === "rhythm") {
      const bpm = bpmOf(b.bpm);
      if (bpm) body = `Tempo: ${bpm} BPM (1 beat = ${round3(60 / bpm)} s, 1 bar of 4 beats = ${round3(240 / bpm)} s)${body ? "\n" + body : ""}`;
    }
    if (body) parts.push(`### ${sec.heading}\n${body}`);
  }
  for (const [h, body] of Object.entries(b.extra ?? {})) if (body.trim()) parts.push(`### ${h}\n${body.trim()}`);
  return parts.length ? parts.join("\n\n") : PLACEHOLDER;
}

function briefBlock(b: Brief) {
  return `${BRIEF_BEGIN} (the user's brief: edit it here, in the AE panel's Brief... dialog, or ask Claude) -->\n## Project brief\n\n${renderBrief(b)}\n${BRIEF_END}`;
}

export function parseBrief(block: string): Brief {
  const b: Brief = {};
  const body = block.replace(/^.*\n/, "").replace(BRIEF_END, "").replace(/^\s*## Project brief\s*\n/, "");
  const chunks = body.split(/^### +(.+)$/m);
  const intro = chunks[0].trim();
  if (intro && intro !== PLACEHOLDER) b.intro = intro;
  for (let i = 1; i < chunks.length; i += 2) {
    const heading = chunks[i].trim();
    let text = (chunks[i + 1] ?? "").trim();
    const sec = BRIEF_SECTIONS.find((s) => s.aliases.includes(normHead(heading)));
    if (!sec) { (b.extra ??= {})[heading] = text; continue; }
    if (sec.key === "rhythm") {
      const m = text.match(/^Tempo:\s*([\d.,]+)\s*BPM.*$/im);
      if (m) { b.bpm = bpmOf(m[1]) ?? undefined; text = text.replace(m[0], "").trim(); }
    }
    (b as any)[sec.key] = text;
  }
  return b;
}

/* ------------------------------------------------------------------ snapshot */

export interface Snapshot {
  aeVersion?: string;
  language?: string | null;
  project?: { name?: string; path?: string | null; bitsPerChannel?: number; expressionEngine?: string | null; numItems?: number };
  comps?: {
    name: string; width: number; height: number; frameRate: number; duration: number; numLayers: number; usedIn: number; folder?: string;
    markers?: { time: number; comment: string }[];
    audio?: string[];
  }[];
  numComps?: number;
  fonts?: string[];
  colors?: string[];
  footage?: { total: number; kinds: Record<string, number> };
  missing?: { name: string; path?: string | null }[];
  renderQueue?: { comp: string; status: string; output?: string | null }[];
  motionReferences?: { comp: string; layers: { layer: string; animates: string[]; from?: number; to?: number; note?: string }[] }[];
  truncated?: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");

function snapshotMarkdown(s: Snapshot | undefined): string {
  if (!s) return "_Not captured yet. It fills in the first time ae-mcp talks to After Effects with this project open._";
  const out: string[] = [];
  const p = s.project ?? {};
  const facts = [`After Effects ${s.aeVersion ?? "?"}${s.language ? ` (${s.language})` : ""}`];
  if (p.bitsPerChannel) facts.push(`${p.bitsPerChannel} bpc`);
  if (p.expressionEngine) facts.push(`${/javascript/i.test(p.expressionEngine) ? "JavaScript" : "Legacy ExtendScript"} expressions`);
  if (p.numItems !== undefined) facts.push(`${p.numItems} project items`);
  out.push(`_Updated ${stamp()} · ${facts.join(" · ")}_`);
  if (s.language && !/^en/i.test(s.language)) {
    out.push("", "> After Effects runs in a non-English language: display names of properties and effects are localized. English names in ae-mcp tools still work; for effect parameters use the matchName/path from get_properties.");
  }
  const comps = s.comps ?? [];
  if (comps.length) {
    out.push("", `**Compositions** (${s.numComps ?? comps.length}; top-level first)`, "", "| Composition | Size | fps | Duration | Layers | Used in |", "|---|---|---|---|---|---|");
    for (const c of comps) {
      out.push(`| ${cell(c.name)}${c.folder ? ` _(${cell(c.folder)})_` : ""} | ${c.width}x${c.height} | ${c.frameRate} | ${c.duration}s | ${c.numLayers} | ${c.usedIn ? `${c.usedIn} comp(s)` : "-"} |`);
    }
    if ((s.numComps ?? 0) > comps.length) out.push("", `_${(s.numComps ?? 0) - comps.length} more not listed; use get_project._`);
    const marked = comps.filter((c) => c.markers?.length);
    if (marked.length) {
      out.push("", "**Timing landmarks** (composition markers)");
      for (const c of marked) out.push(`- ${c.name}: ${c.markers!.map((m) => `${m.time}s${m.comment ? ` ${m.comment}` : ""}`).join(" · ")}`);
    }
    const sound = comps.filter((c) => c.audio?.length);
    if (sound.length) out.push("", `**Audio:** ${sound.map((c) => `${c.name}: ${c.audio!.join(", ")}`).join("; ")}`);
  } else {
    out.push("", "**Compositions:** none yet.");
  }
  if (s.fonts?.length) out.push("", `**Fonts in use:** ${s.fonts.join(", ")}`);
  if (s.colors?.length) out.push("", `**Colors in use** (most used first): ${s.colors.join(", ")}`);
  if (s.footage?.total) {
    const kinds = Object.entries(s.footage.kinds).map(([k, n]) => `${n} ${k}`).join(", ");
    out.push("", `**Footage:** ${s.footage.total} item(s) (${kinds})`);
  }
  if (s.missing?.length) out.push("", `**Missing footage:** ${s.missing.map((m) => `${m.name}${m.path ? ` (${m.path})` : ""}`).join("; ")}`);
  if (s.renderQueue?.length) out.push("", `**Render queue:** ${s.renderQueue.map((r) => `${r.comp} -> ${r.output ?? "?"} (${r.status})`).join("; ")}`);
  const refs = (s.motionReferences ?? []).filter((r) => r.layers.length);
  if (refs.length) {
    out.push("", "**Motion references** (animated by hand; reuse with `copy_animation {from_layer: ...}`)");
    for (const r of refs) {
      const items = r.layers.map((l) => `${l.layer} (${l.animates.join(", ")}${l.from !== undefined ? `, ${l.from}-${l.to}s` : ""}${l.note ? `: ${l.note}` : ""})`);
      out.push(`- ${r.comp}: ${items.join(" · ")}`);
    }
  }
  if (s.truncated) out.push("", "_Large project: the scan stopped early, so fonts/colors may be incomplete._");
  return out.join("\n");
}

function snapshotBlock(s?: Snapshot) {
  return `${SNAP_BEGIN} (generated by ae-mcp; edits inside this block are overwritten) -->\n## Project snapshot\n\n${snapshotMarkdown(s)}\n${SNAP_END}`;
}

/* ------------------------------------------------------------------ files */

function claudeMd(title: string, s?: Snapshot) {
  return `# ${title.replace(/\.aepx?$/i, "")}: After Effects project

This folder holds the After Effects project \`${title}\`. Claude works on it through the
\`${SERVER_NAME}\` MCP server (ae-mcp). Claude Code loads this file automatically when started here.

${briefBlock({})}

${snapshotBlock(s)}

## Working on this project
- Call \`ae_status\` first. If After Effects isn't connected, call it once more after a few seconds
  (the bridge resumes by itself after a save or a dialog); if it still isn't, relay its \`fix\` text.
- Follow the **Project brief** above: style, rhythm (place keyframes on beats when a tempo is given), brand.
- Look before editing (\`get_composition\`, \`get_layer\`, \`get_selection\` for what the user selected).
- Use \`batch\` to build several things in one call (one undo step).
- Keep keyframes on whole frames (times snap to the frame grid; think in frames) and trim each layer to
  when it is visible (\`layer_operation\` \`trim_to_visible\`).
- Reuse the user's hand-made **Motion references** (listed in the snapshot) with \`copy_animation\`.
- After visual changes, check with \`capture_frame\` (\`frames: 6\` gives a contact sheet of the motion).
- Save before risky operations (\`project_file\` save). Never discard unsaved work without asking.
- Put renders in \`./renders/\` next to the project unless told otherwise.
- Record decisions in **Notes** with \`project_notes\` (\`add_note\`); when the user describes the style,
  rhythm or other brief topics, update the brief with \`project_notes\` (\`set_brief\`).
- **Comments**: the user pins requests on comps, layers, properties and keyframes in the AE MCP panel.
  \`list_comments\`, do the work, check it, then \`resolve_comment\` with a one-line summary.
- **Skills**: techniques and the user's plugins (texturing, 3D, project cleanup, AECrack, Duik...) are in
  \`.claude/skills/\` and \`get_skill\`. Read the matching one before using a technique.
- **Plan mode is for creative direction**: look (status, inspect, capture_frame, comments, skills) and
  discuss timing, easing, layout and look. Don't change the project or run scripts until the plan is approved.

${NOTES_HEADING}
<!-- Decisions, conventions and preferences for this project, newest last. -->
`;
}

function writeIfChanged(file: string, content: string, written: string[]) {
  const cur = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (cur === content) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  written.push(file);
}

/** Replace the block between `begin...` and `end`, or insert it before `before` (or at the end). */
function putBlock(txt: string, begin: string, end: string, block: string, before?: string): string {
  const a = txt.indexOf(begin), b = txt.indexOf(end);
  if (a >= 0 && b > a) return txt.slice(0, a) + block + txt.slice(b + end.length);
  const at = before ? txt.indexOf(before) : -1;
  if (at >= 0) return txt.slice(0, at) + block + "\n\n" + txt.slice(at);
  return txt.replace(/\s*$/, "\n\n") + block + "\n";
}

/* Other modules (skills) add their files to the .claude folder through this hook, so this module
 * doesn't import them (they import it). */
type ContextHook = (dir: string, written: string[]) => void;
const contextHooks: ContextHook[] = [];
export function onEnsureContext(fn: ContextHook) { contextHooks.push(fn); }

export interface ContextResult {
  dir: string;
  claudeMd: string;
  written: string[];
  warnings: string[];
}

/**
 * Create the .claude folder (first time: CLAUDE.md, settings.json with the default permission mode,
 * skill) and refresh the snapshot block when a snapshot is given. Never talks to After Effects, so
 * it is safe to call from `ae-mcp launch` (run by the panel). Returns null when disabled.
 */
export function ensureContext(t: ProjectTarget, snapshot?: Snapshot): ContextResult | null {
  if (!projectContextEnabled() || !existsSync(t.dir)) return null;
  const base = join(t.dir, ".claude");
  const mdFile = join(base, "CLAUDE.md");
  const written: string[] = [];
  const warnings: string[] = [];
  try {
    if (!existsSync(mdFile)) {
      writeIfChanged(mdFile, claudeMd(t.title, snapshot), written);
      try {
        if (readPermissionMode(t.dir) === null) written.push(applyPermissionMode(t.dir, defaultPermissionMode()));
      } catch (e: any) {
        warnings.push(`${join(base, "settings.json")}: ${e?.message ?? e}; left unchanged.`);
      }
    } else {
      const cur = readFileSync(mdFile, "utf8");
      let next = cur;
      // Files from ae-mcp 0.2 have no brief yet: add the (empty) brief above the snapshot.
      if (!next.includes(BRIEF_BEGIN)) next = putBlock(next, BRIEF_BEGIN, BRIEF_END, briefBlock({}), SNAP_BEGIN);
      if (snapshot) {
        const block = snapshotBlock(snapshot);
        const a = next.indexOf(SNAP_BEGIN), b = next.indexOf(SNAP_END);
        // The timestamp changes every time; only rewrite when the facts changed.
        const facts = (x: string) => x.replace(/_Updated [^·]*·/, "");
        if (!(a >= 0 && b > a && facts(next.slice(a, b + SNAP_END.length)) === facts(block))) next = putBlock(next, SNAP_BEGIN, SNAP_END, block);
      }
      if (next !== cur) writeIfChanged(mdFile, next, written);
    }
    for (const fn of contextHooks) fn(t.dir, written);
  } catch (e: any) {
    warnings.push(`Could not write ${base}: ${e?.message ?? e}`);
  }
  return { dir: t.dir, claudeMd: mdFile, written, warnings };
}

export function ensureProjectContext(aepPath: string, snapshot?: Snapshot): ContextResult | null {
  const t = targetForAep(aepPath);
  return t ? ensureContext(t, snapshot) : null;
}

function claudeMdText(dir: string): string | null {
  const f = join(dir, ".claude", "CLAUDE.md");
  return existsSync(f) ? readFileSync(f, "utf8") : null;
}

export function readBrief(dir: string): Brief {
  const txt = claudeMdText(dir);
  if (!txt) return {};
  const a = txt.indexOf(BRIEF_BEGIN), b = txt.indexOf(BRIEF_END);
  return a >= 0 && b > a ? parseBrief(txt.slice(a, b + BRIEF_END.length)) : {};
}

/** The brief as markdown sections, or null when it is empty. */
export function briefText(dir: string): string | null {
  const b = readBrief(dir);
  const md = renderBrief(b);
  return md === PLACEHOLDER ? null : md;
}

/**
 * Update the brief. Fields in `patch` replace the current ones (an empty string clears a field);
 * fields not mentioned are kept unless `replace` is true.
 */
export function writeBrief(t: ProjectTarget, patch: Brief, replace = false): string {
  const ctx = ensureContext(t);
  if (!ctx) throw new Error("Project context files are turned off (projectContext: false / AEMCP_PROJECT_CONTEXT=0).");
  const cur = replace ? {} : readBrief(t.dir);
  const next: Brief = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    if (k === "extra") next.extra = { ...(next.extra ?? {}), ...(v as Record<string, string>) };
    else (next as any)[k] = k === "bpm" ? (bpmOf(v) ?? undefined) : String(v);
  }
  const txt = readFileSync(ctx.claudeMd, "utf8");
  writeFileSync(ctx.claudeMd, putBlock(txt, BRIEF_BEGIN, BRIEF_END, briefBlock(next), SNAP_BEGIN), "utf8");
  return ctx.claudeMd;
}

/** The "Notes" section of a project's CLAUDE.md (without its heading), or null. */
export function readNotes(aepPath: string): string | null {
  const dir = projectDirFor(aepPath);
  return dir ? readNotesIn(dir) : null;
}

/**
 * The "Notes" section of the CLAUDE.md in a project folder (without its heading), or null. Sections the
 * user added after it are included unless `onlyNotes` (the panel's notes editor only edits the bullets).
 */
export function readNotesIn(dir: string, onlyNotes = false): string | null {
  const txt = claudeMdText(dir);
  if (!txt) return null;
  const i = txt.indexOf(`\n${NOTES_HEADING}`);
  if (i < 0) return null;
  const rest = txt.slice(i + NOTES_HEADING.length + 1);
  const next = onlyNotes ? rest.indexOf("\n## ") : -1;
  const body = (next < 0 ? rest : rest.slice(0, next)).replace(/<!--[\s\S]*?-->/g, "").trim();
  return body || null;
}

/** Append a dated bullet to the Notes section (created if the user removed it). */
export function addNote(aepPath: string, text: string): string {
  const dir = projectDirFor(aepPath);
  if (!dir) throw new Error("This project location can't hold notes.");
  const f = join(dir, ".claude", "CLAUDE.md");
  let txt = readFileSync(f, "utf8");
  if (!txt.includes(`\n${NOTES_HEADING}`)) txt = txt.replace(/\s*$/, `\n\n${NOTES_HEADING}\n`);
  const line = `- ${stamp().slice(0, 10)}: ${text.trim().replace(/\s*\n\s*/g, " ")}`;
  // Notes is the last section unless the user added more after it: insert before the next "## ".
  const start = txt.indexOf(`\n${NOTES_HEADING}`) + 1;
  const next = txt.indexOf("\n## ", start + NOTES_HEADING.length);
  if (next < 0) txt = txt.replace(/\s*$/, "\n") + line + "\n";
  else txt = txt.slice(0, next).replace(/\s*$/, "\n") + line + "\n" + txt.slice(next);
  writeFileSync(f, txt, "utf8");
  return f;
}

export interface Note { date: string | null; text: string }

/** Split the Notes section into its "- YYYY-MM-DD: text" bullets (other lines join the bullet above). */
export function parseNotes(body: string | null): Note[] {
  const notes: Note[] = [];
  for (const raw of (body ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^[-*]\s+(?:(\d{4}-\d{2}-\d{2}):\s*)?([\s\S]*)$/);
    if (m) notes.push({ date: m[1] ?? null, text: m[2].trim() });
    else if (notes.length) notes[notes.length - 1].text += ` ${line}`;
    else notes.push({ date: null, text: line });
  }
  return notes;
}

/**
 * Replace the bullets of the Notes section (what the panel's notes editor saves). Notes without a date get
 * today's; empty ones are dropped. Anything after the next "## " heading is kept.
 */
export function writeNotes(t: ProjectTarget, notes: Note[]): string {
  const ctx = ensureContext(t);
  if (!ctx) throw new Error("Project context files are turned off (projectContext: false / AEMCP_PROJECT_CONTEXT=0).");
  let txt = readFileSync(ctx.claudeMd, "utf8");
  if (!txt.includes(`\n${NOTES_HEADING}`)) txt = txt.replace(/\s*$/, `\n\n${NOTES_HEADING}\n`);
  const start = txt.indexOf(`\n${NOTES_HEADING}`) + 1;
  const bodyStart = start + NOTES_HEADING.length;
  const next = txt.indexOf("\n## ", bodyStart);
  const end = next < 0 ? txt.length : next;
  const comment = txt.slice(bodyStart, end).match(/<!--[\s\S]*?-->/)?.[0] ?? "<!-- Decisions, conventions and preferences for this project, newest last. -->";
  const today = stamp().slice(0, 10);
  const lines = notes
    .map((n) => ({ date: n.date && /^\d{4}-\d{2}-\d{2}$/.test(n.date) ? n.date : today, text: String(n.text ?? "").trim().replace(/\s*\n\s*/g, " ") }))
    .filter((n) => n.text)
    .map((n) => `- ${n.date}: ${n.text}`);
  const section = `\n${comment}\n${lines.join("\n")}${lines.length ? "\n" : ""}`;
  txt = txt.slice(0, bodyStart) + section + (next < 0 ? "" : txt.slice(end));
  writeFileSync(ctx.claudeMd, txt, "utf8");
  return ctx.claudeMd;
}

/** The generated snapshot block as titled groups of plain lines (tables become "a · b · c" rows). */
export function snapshotSections(dir: string): { title: string; lines: string[] }[] {
  const txt = claudeMdText(dir);
  if (!txt) return [];
  const a = txt.indexOf(SNAP_BEGIN), b = txt.indexOf(SNAP_END);
  if (a < 0 || b < a) return [];
  const body = txt.slice(txt.indexOf("\n", a) + 1, b).replace(/^## Project snapshot\s*/m, "").trim();
  const plain = (s: string) => s.replace(/\*\*|`/g, "").replace(/^_|_$/g, "").replace(/\\\|/g, "|").trim();
  const out: { title: string; lines: string[] }[] = [];
  for (const chunk of body.split(/\n\s*\n/)) {
    const rows = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!rows.length) continue;
    let title = "Project", lines = rows;
    const head = rows[0].match(/^\*\*([^*]+)\*\*:?\s*(.*)$/);
    if (head) {
      title = head[1].trim();
      lines = head[2] ? [head[2], ...rows.slice(1)] : rows.slice(1);
    } else if (rows[0].startsWith(">")) title = "Note";
    const clean: string[] = [];
    for (const l of lines) {
      if (/^\|?\s*-{3}/.test(l) || /^\|\s*Composition\s*\|/.test(l)) continue; // table header and rule
      if (l.startsWith("|")) clean.push(l.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => plain(c)).filter((c) => c && c !== "-").join(" · "));
      else clean.push(plain(l.replace(/^>\s*/, "").replace(/^-\s+/, "")));
    }
    if (head && /^\(.*\)$/.test(clean[0] ?? "")) title += ` ${clean.shift()}`;
    // a table is its own paragraph after its "**Heading**" line
    if (!head && rows[0].startsWith("|") && out.length) { out[out.length - 1].lines.push(...clean.filter(Boolean)); continue; }
    out.push({ title, lines: clean.filter(Boolean) });
  }
  return out;
}

/* ------------------------------------------------------------------ background refresh */

const lastRefresh = new Map<string, number>();
const inFlight = new Set<string>();
const REFRESH_MS = 2 * 60 * 1000;

/** Fetch a snapshot from After Effects and write the context. */
export async function refreshProjectContext(): Promise<ContextResult | null> {
  if (!projectContextEnabled()) return null;
  const snap = await call<Snapshot>("project_snapshot", {}, { timeoutMs: 30_000 });
  // Use the project that is open now (the user may have switched since the refresh was scheduled).
  const path = snap?.project?.path;
  if (!path) return null;
  lastRefresh.set(path, Date.now());
  return ensureProjectContext(path, snap);
}

/** Fire-and-forget refresh, at most once every 2 minutes per project unless forced. */
export function scheduleRefresh(aepPath: string | null | undefined, force = false) {
  if (!aepPath || !projectContextEnabled() || !projectDirFor(aepPath) || inFlight.has(aepPath)) return;
  if (!force && Date.now() - (lastRefresh.get(aepPath) ?? 0) < REFRESH_MS) return;
  lastRefresh.set(aepPath, Date.now());
  inFlight.add(aepPath);
  refreshProjectContext()
    .catch(() => { /* best effort: AE busy or disconnected */ })
    .finally(() => inFlight.delete(aepPath));
}
