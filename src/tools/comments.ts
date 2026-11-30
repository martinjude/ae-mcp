import { z } from "zod";
import { call } from "../bridge.js";
import { changeComment, type Comment, loadComments, type ProjectRef, storeLocation } from "../comments-store.js";
import { fail, ok, type ToolDef } from "./registry.js";

/*
 * Comments the user pins in the AE MCP panel on a comp, layers, properties, keyframes or project items
 * ("make this entrance snappier"). Claude lists them, does the work, and resolves them with a summary.
 */

/** The project open in After Effects now (name + path), cheap. */
export async function currentProject(): Promise<ProjectRef> {
  const p = await call<{ name: string | null; path: string | null }>("project_info", {}, { timeoutMs: 10_000 });
  return { name: p?.name ?? "Untitled Project", path: p?.path ?? null };
}

/** Comments with where their targets are now (names may have changed, layers may be gone). */
export async function locate(list: Comment[]) {
  if (!list.length) return [];
  let found: any[] = [];
  try {
    const r = await call<{ targets: any[] }>("comment_locate", { targets: list.map((c) => c.target) }, { timeoutMs: 20_000 });
    found = r?.targets ?? [];
  } catch { /* still return the stored targets */ }
  return list.map((c, i) => {
    const t = c.target ?? ({ kind: "project", label: "project" } as any);
    const now = found[i];
    return {
      n: c.n,
      id: c.id,
      status: c.status,
      text: c.text,
      on: t.label,
      kind: t.kind,
      comp: now?.comp ?? t.comp?.name,
      layers: now?.layers ?? t.layers?.map((l: any) => ({ index: l.index, name: l.name })),
      properties: t.props?.map((p: any) => ({ layer: p.layer, path: p.path, name: p.name, keyTimes: p.keyTimes })),
      items: now?.items ?? t.items?.map((x: any) => x.name),
      time: t.time,
      timecode: t.timecode,
      missing: now && !now.found ? now.missing ?? `layer(s) ${(now.missingLayers ?? []).join(", ")}` : now?.missingLayers ? `some layers were deleted: ${now.missingLayers.join(", ")}` : undefined,
      replies: c.replies.length ? c.replies.map((r) => `${r.author === "agent" ? "you" : "user"}: ${r.text}`) : undefined,
      created: c.created,
    };
  });
}

const commentRef = z.union([z.number(), z.string()]).describe("The comment's number (3 or \"#3\") or id, from list_comments.");

export const commentTools: ToolDef[] = [
  {
    name: "list_comments",
    title: "List the user's comments",
    category: "project",
    readOnly: true,
    description:
      "Comments the user pinned in the AE MCP panel on a composition, layers, properties, keyframes or project items, with what they ask for. " +
      "Each one tells you the comp, the layers (current names and indexes), property paths, selected keyframe times and the comp time it was made at. " +
      "Work through open comments one by one: inspect the target, make the change, check it with capture_frame, then resolve_comment with a one-line summary. " +
      "If a comment is unclear, ask with reply_comment instead of guessing.",
    input: {
      status: z.enum(["open", "resolved", "all"]).optional().describe("Which comments (default open)."),
    },
    handler: async (args) => {
      try {
        const project = await currentProject();
        const pc = loadComments(project);
        const status = args.status ?? "open";
        const list = pc.comments.filter((c) => status === "all" || c.status === status).sort((a, b) => a.n - b.n);
        const open = pc.comments.filter((c) => c.status === "open").length;
        return ok({
          project: project.name,
          store: storeLocation(project).file,
          open,
          resolved: pc.comments.length - open,
          comments: await locate(list),
          tip: list.length
            ? "Resolve each one when done: resolve_comment {comment: <n>, summary: '<what you changed>'}."
            : status === "open" ? "No open comments. The user adds them from the AE MCP panel (+ Comment) on what they select." : undefined,
        });
      } catch (e) {
        return fail(e);
      }
    },
  },
  {
    name: "reply_comment",
    title: "Reply to a comment",
    category: "project",
    description: "Reply to one of the user's comments (to ask a question or explain a choice). Pass resolve: true to also mark it done.",
    input: {
      comment: commentRef,
      text: z.string().min(1).describe("Your reply."),
      resolve: z.boolean().optional().describe("Also resolve the comment."),
    },
    handler: async (args) => {
      try {
        const project = await currentProject();
        const c = changeComment(project, args.comment, (c) => {
          c.replies.push({ author: "agent", text: String(args.text).trim(), time: new Date().toISOString() });
          if (args.resolve) { c.status = "resolved"; c.resolvedAt = new Date().toISOString(); }
        });
        return ok({ comment: c.n, status: c.status, replies: c.replies.length });
      } catch (e) {
        return fail(e);
      }
    },
  },
  {
    name: "resolve_comment",
    title: "Resolve a comment",
    category: "project",
    description: "Mark one of the user's comments as done, with a one-line summary of what you changed (shown to the user in the panel).",
    input: {
      comment: commentRef,
      summary: z.string().min(1).describe("One line: what you changed, e.g. 'Entrance now 8 frames with overshoot'."),
    },
    handler: async (args) => {
      try {
        const project = await currentProject();
        const c = changeComment(project, args.comment, (c) => {
          c.replies.push({ author: "agent", text: String(args.summary).trim(), time: new Date().toISOString() });
          c.status = "resolved";
          c.resolvedAt = new Date().toISOString();
        });
        const left = loadComments(project).comments.filter((x) => x.status === "open").map((x) => `#${x.n}`);
        return ok({ comment: c.n, status: c.status, stillOpen: left.length ? left : "none" });
      } catch (e) {
        return fail(e);
      }
    },
  },
];
