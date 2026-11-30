import { z } from "zod";
import { call, ensureConnected } from "../bridge.js";
import { getEngine } from "../engine.js";
import { paths, SERVER_VERSION } from "../paths.js";
import { commentLine, loadComments } from "../comments-store.js";
import { briefText, projectDirFor, readNotes, scheduleRefresh } from "../project-context.js";
import { allSkills } from "../skills.js";
import { bool, comp, int, layer } from "../schemas.js";
import { fail, ok, type ToolDef } from "./registry.js";

export const inspectTools: ToolDef[] = [
  {
    name: "ae_status",
    title: "Check After Effects connection",
    category: "status",
    readOnly: true,
    description:
      "Check whether After Effects is connected and get an overview: AE version, open project, active composition and the list of compositions. " +
      "Call this FIRST in a session. If it reports not connected, relay the `fix` text to the user and stop.",
    input: {},
    handler: async () => {
      // A save or dialog in After Effects pauses the bridge; this resumes it (and waits briefly) when needed.
      const conn = await ensureConnected();
      const engine = getEngine();
      const base = {
        connected: conn.state === "connected" || conn.state === "busy",
        state: conn.state,
        message: conn.message,
        fix: conn.fix,
        server: { version: SERVER_VERSION, engineVersion: engine.version, bridgeFolder: paths.bridge },
        panel: conn.panel
          ? { version: conn.panel.panelVersion, aeVersion: conn.panel.aeVersion, running: conn.panel.running, lastHeartbeatSecondsAgo: Math.round((conn.heartbeatAgeMs ?? 0) / 1000), commandsProcessed: conn.panel.processed }
          : null,
      };
      if (!base.connected) return ok(base);
      try {
        const ae = await call("status", {}, { timeoutMs: 15_000 });
        const notes: string[] = [];
        if (ae?.language && !/^en/i.test(ae.language)) {
          notes.push(`After Effects runs in ${ae.language}: display names of properties and effects are localized. English names in this server's tools still work (they map to internal match names); for effect parameters use the matchName/path values returned by get_properties.`);
        }
        const aep: string | null = ae?.project?.path ?? null;
        let projectNotes: string | undefined;
        let projectBrief: string | undefined;
        if (aep) {
          // Keep <project folder>/.claude/CLAUDE.md current (in the background, throttled).
          scheduleRefresh(aep);
          const n = readNotes(aep);
          if (n) projectNotes = n.length > 3000 ? n.slice(0, 3000) + "\n..." : n;
          const dir = projectDirFor(aep);
          const b = dir ? briefText(dir) : null;
          if (b) projectBrief = b.length > 4000 ? b.slice(0, 4000) + "\n..." : b;
        }
        const ctxDir = aep ? projectDirFor(aep) : null;
        let openComments: { count: number; first: string[]; next: string } | undefined;
        try {
          const name = ae?.project?.name ?? (aep ? aep.split(/[\\/]/).pop() : null);
          if (name) {
            const open = loadComments({ name, path: aep }).comments.filter((c) => c.status === "open");
            if (open.length) openComments = { count: open.length, first: open.slice(0, 5).map(commentLine), next: "list_comments, do the work, then resolve_comment" };
          }
        } catch { /* no comments */ }
        const skills = allSkills().filter((s) => s.available).map((s) => s.name);
        const refs = ae?.motionReferences;
        if (refs) delete ae.motionReferences;
        return ok({
          ...base,
          afterEffects: ae,
          motionReferences: refs?.length
            ? { comps: refs, tip: "Animations the user made by hand: reuse them with copy_animation {from_layer: '<layer>', layers: [...]} instead of inventing that motion." }
            : undefined,
          notes: notes.length ? notes : undefined,
          projectContext: ctxDir ? `${ctxDir}/.claude/CLAUDE.md (project memory: brief, snapshot, notes; update with project_notes)` : undefined,
          projectBrief,
          projectNotes,
          openComments,
          skills: { available: skills, tip: "get_skill {name} before using a technique or one of the user's plugins." },
        });
      } catch (e) {
        const r = fail(e);
        return { ...r, content: [{ type: "text", text: JSON.stringify(base, null, 1) }, ...r.content] };
      }
    },
  },
  {
    name: "get_selection",
    title: "What is selected in After Effects",
    category: "inspect",
    readOnly: true,
    description:
      "See what the user has selected in After Effects: the active composition, current time and work area, selected layers, selected properties " +
      "(with paths and values) and selected keyframes, plus selected Project panel items. Use it when the user says 'this layer', 'these keyframes' or 'the selection'.",
    input: {
      max_keyframes: int("Max selected keyframes listed per property (default 20).").optional(),
    },
  },
  {
    name: "get_project",
    title: "List project items",
    category: "inspect",
    readOnly: true,
    description: "List the items in the open After Effects project (compositions, footage, solids, folders) with ids, sizes and durations.",
    input: {
      type: z.enum(["all", "composition", "footage", "video", "image", "audio", "solid", "folder"]).optional().describe("Only list this kind of item (default all)."),
      search: z.string().optional().describe("Only items whose name contains this text."),
      limit: int("Max items to return (default 200).").optional(),
    },
  },
  {
    name: "get_composition",
    title: "Inspect a composition",
    category: "inspect",
    readOnly: true,
    description:
      "Get a composition's settings (size, fps, duration, background) and its layers, top to bottom, with index, name, type, timing, parent and flags. " +
      "Use the returned layer names or indices in other tools.",
    input: {
      comp,
      include_layers: bool("Include the layer list (default true).").optional(),
      max_layers: int("Max layers to list (default 200).").optional(),
    },
  },
  {
    name: "get_layer",
    title: "Inspect a layer",
    category: "inspect",
    readOnly: true,
    description:
      "Get details of one layer: transform values (position, scale, rotation, opacity, anchor point), bounds, text settings, effects, masks, markers, " +
      "and every animated or expression-driven property with its keyframes.",
    input: {
      comp,
      layer,
      include_effect_params: bool("Also list each effect's parameters and values.").optional(),
      max_keyframes: int("Max keyframes listed per animated property (default 12).").optional(),
    },
  },
  {
    name: "get_properties",
    title: "Explore layer properties",
    category: "inspect",
    readOnly: true,
    description:
      "List a layer's property tree as flat entries with `path`, display name, match name, value type, current value, keyframe count and expression. " +
      "Use it to discover the exact `path` to pass to set_property, set_keyframes or set_expression (for example effect parameters or shape fill colors).",
    input: {
      comp,
      layer,
      path: z.string().optional().describe("Start from this group, e.g. 'Effects' or 'Contents'. Default: the whole layer."),
      depth: int("How many levels deep to list (default 3).").optional(),
      search: z.string().optional().describe("Only properties whose name or match name contains this text, e.g. 'color'."),
      animated_only: bool("Only properties that have keyframes or expressions.").optional(),
      include_values: bool("Include current values (default true).").optional(),
      limit: int("Max entries (default 300).").optional(),
    },
  },
  {
    name: "list_effects",
    title: "Search available effects",
    category: "effects",
    readOnly: true,
    description: "Search the effects installed in After Effects by name or category. Returns display names and match names to use with apply_effect.",
    input: {
      search: z.string().optional().describe("Text to look for in the effect name, e.g. 'blur' or 'glow'."),
      category: z.string().optional().describe("Category filter, e.g. 'Blur & Sharpen'."),
      limit: int("Max results (default 60).").optional(),
    },
  },
  {
    name: "list_fonts",
    title: "Search installed fonts",
    category: "inspect",
    readOnly: true,
    description: "Search installed fonts (After Effects 24+). Returns families and PostScript names to pass as `font` to the text tools.",
    input: {
      search: z.string().optional().describe("Family or PostScript name fragment, e.g. 'helvetica'."),
      limit: int("Max families (default 60).").optional(),
    },
  },
];
