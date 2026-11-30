import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { paths } from "./paths.js";
import { projectDirFor } from "./project-context.js";

/*
 * Comments the user pins on what is selected in After Effects (a comp, layers, properties, keyframes or
 * project items) for Claude to work on. Stored per project:
 *   saved project:   <folder>/.claude/comments.json   (several .aep in a folder share it, keyed by file name)
 *   unsaved project: <ae-mcp folder>/comments/<project name>.json
 * The panel (through the CLI) and Claude (through MCP tools) both edit them: every change re-reads the
 * file and replaces it atomically.
 */

export interface CommentReply {
  author: "user" | "agent";
  text: string;
  time: string;
}

/** What the comment is about, as captured from the selection (engine command comment_target). */
export interface CommentTarget {
  kind: "project" | "item" | "comp" | "layer" | "property" | "keyframe";
  /** "Main › Title › Position › 2 keys 0:00:01:00-0:00:01:12" */
  label: string;
  comp?: { id: number; name: string };
  /** Comp time when the comment was made (seconds). */
  time?: number;
  frame?: number;
  timecode?: string;
  layers?: { id: number | null; index: number; name: string }[];
  props?: { layerId: number | null; layer: string | null; path: string; name: string; group?: boolean; keyTimes?: number[] }[];
  items?: { id: number; name: string; type?: string | null }[];
}

export interface Comment {
  id: string;
  /** Number shown in the panel ("#3"). */
  n: number;
  text: string;
  author: "user" | "agent";
  status: "open" | "resolved";
  created: string;
  updated?: string;
  resolvedAt?: string;
  target: CommentTarget;
  replies: CommentReply[];
}

export interface ProjectComments {
  next: number;
  comments: Comment[];
}

interface StoreFile {
  version: 1;
  projects: Record<string, ProjectComments>;
}

export interface ProjectRef {
  name: string;
  path: string | null;
}

export function storeLocation(p: ProjectRef): { file: string; key: string } {
  const dir = p.path ? projectDirFor(p.path) : null;
  if (dir) return { file: join(dir, ".claude", "comments.json"), key: basename(p.path!) };
  const safe = p.name.replace(/[\/\\:*?"<>|]+/g, "_").slice(0, 120) || "Untitled";
  return { file: join(paths.comments, `${safe}.json`), key: p.name };
}

function readStore(file: string): StoreFile {
  try {
    const s = JSON.parse(readFileSync(file, "utf8"));
    if (s && typeof s === "object" && s.projects) return s;
  } catch { /* new */ }
  return { version: 1, projects: {} };
}

const empty = (): ProjectComments => ({ next: 1, comments: [] });

export function loadComments(p: ProjectRef): ProjectComments {
  const { file, key } = storeLocation(p);
  return readStore(file).projects[key] ?? empty();
}

/** Read-modify-write of one project's comments. */
export function updateComments<T>(p: ProjectRef, fn: (pc: ProjectComments) => T): { result: T; data: ProjectComments; file: string } {
  const { file, key } = storeLocation(p);
  const store = existsSync(file) ? readStore(file) : { version: 1 as const, projects: {} };
  const pc = store.projects[key] ?? empty();
  const result = fn(pc);
  store.projects[key] = pc;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", "utf8");
  renameSync(tmp, file);
  return { result, data: pc, file };
}

export const nowIso = () => new Date().toISOString();
export const newId = () => `c${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

/** A comment by id, or by its number ("3", 3, "#3"). */
export function findComment(pc: ProjectComments, ref: unknown): Comment | null {
  const s = String(ref ?? "").trim().replace(/^#/, "");
  if (!s) return null;
  return pc.comments.find((c) => c.id === s) ?? (/^\d+$/.test(s) ? pc.comments.find((c) => c.n === Number(s)) ?? null : null);
}

export function addComment(p: ProjectRef, text: string, target: CommentTarget, author: "user" | "agent" = "user"): { comment: Comment; file: string } {
  const { result, file } = updateComments(p, (pc) => {
    const c: Comment = { id: newId(), n: pc.next++, text: text.trim(), author, status: "open", created: nowIso(), target, replies: [] };
    pc.comments.push(c);
    return c;
  });
  return { comment: result, file };
}

/** Reply, resolve, reopen... on one comment. Throws when it doesn't exist. */
export function changeComment(p: ProjectRef, ref: unknown, fn: (c: Comment, pc: ProjectComments) => void): Comment {
  const { result } = updateComments(p, (pc) => {
    const c = findComment(pc, ref);
    if (!c) {
      const open = pc.comments.filter((x) => x.status === "open").map((x) => `#${x.n}`);
      throw new Error(`No comment ${String(ref)}. ${open.length ? `Open comments: ${open.join(", ")}.` : "There are no open comments."}`);
    }
    fn(c, pc);
    c.updated = nowIso();
    return c;
  });
  return result;
}

/** One line per comment, for ae_status and the hook. */
export function commentLine(c: Comment): string {
  return `#${c.n} on ${c.target?.label ?? "the project"}: ${c.text.replace(/\s+/g, " ").slice(0, 160)}`;
}
