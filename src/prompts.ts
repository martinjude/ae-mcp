import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/*
 * MCP prompts: ready-made workflows. Claude Code lists them as slash commands
 * (/mcp__after-effects__review_composition ...); other clients show them in their prompt picker.
 */

const user = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });
const compRef = (comp?: string) => (comp ? `the composition "${comp}"` : "the active composition");

export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    "review_composition",
    {
      title: "Review a composition",
      description: "Look at a composition's frames and timing, list concrete problems, and propose fixes.",
      argsSchema: {
        comp: z.string().optional().describe("Composition name (default: the active one)."),
        intent: z.string().optional().describe("What it should achieve, e.g. 'energetic 5s product intro for Instagram'."),
      },
    },
    ({ comp, intent }) =>
      user(`Review ${compRef(comp)} in After Effects${intent ? ` against this intent: ${intent}` : ""}.

1. ae_status, then get_composition${comp ? ` {comp: "${comp}"}` : ""} to see the layers and timing.
2. capture_frame with frames: 8 to see the motion as a contact sheet, plus single frames at key moments if something needs a closer look.
3. Check: composition and balance, alignment and safe margins, text legibility and hierarchy, color and contrast, pacing and easing
   (inspect animated properties with get_layer), consistency with the project's conventions (project_notes read).
4. Report the issues ranked by impact, each with the concrete fix (tool + arguments). Ask me before applying them.`),
  );

  server.registerPrompt(
    "animate_title",
    {
      title: "Animated title",
      description: "Build an animated title card in one go, then check it.",
      argsSchema: {
        text: z.string().describe("The title text."),
        style: z.string().optional().describe("Look and feel, e.g. 'minimal, white on deep navy, smooth cascade'."),
        comp: z.string().optional().describe("Existing composition to use (default: create one)."),
      },
    },
    ({ text, style, comp }) =>
      user(`Create an animated title in After Effects with the text "${text}"${style ? `, style: ${style}` : ""}.

- ae_status first; follow any conventions in projectNotes (fonts, colors) and pick a font with list_fonts if none is set.
- ${comp ? `Work in "${comp}".` : "Create a 1920x1080, 5 s composition unless the project uses another format."}
- Use one batch call for the build: background, the text layer, and any supporting shapes.
- Animate the text with text_animator (a preset like cascade_in or blur_in, about 0.8-1.2 s), then refine timing with edit_keyframes
  (e.g. bezier 'ease_out_expo'). Add a subtle exit near the end.
- Check with capture_frame frames: 6 and fix what looks off. Finish with a one-line summary of what you built.`),
  );

  server.registerPrompt(
    "lower_third",
    {
      title: "Lower third",
      description: "Build an animated lower third (name + title) with a bar, ready to reuse.",
      argsSchema: {
        name: z.string().describe("Person's name (first line)."),
        title: z.string().optional().describe("Role or subtitle (second line)."),
        comp: z.string().optional().describe("Composition to add it to (default: the active one)."),
      },
    },
    ({ name, title, comp }) =>
      user(`Add an animated lower third to ${compRef(comp)}: "${name}"${title ? ` / "${title}"` : ""}.

- ae_status first; reuse the project's fonts and colors from projectNotes when present.
- In one batch: a null "LT Control", an accent bar (add_shape_layer rectangle), the name and title text layers, all parented to the null,
  left-aligned in the lower-left title-safe area (about 8% from the left and 12% from the bottom).
- Animate in over about 0.6 s (bar first, texts staggered with arrange_layers stagger, step 0.08) and out near the end with reverse animations.
- Precompose it as "Lower Third - ${name}" so it can be reused, then check with capture_frame frames: 6.`),
  );

  server.registerPrompt(
    "explain_project",
    {
      title: "Explain this project",
      description: "Summarize the open After Effects project and record its conventions in the project notes.",
      argsSchema: {},
    },
    () =>
      user(`Explain the After Effects project that is open.

1. ae_status, then project_notes {operation: "refresh"} and get_project.
2. Open the 2-3 main (top-level) compositions with get_composition and look at them with capture_frame frames: 6.
3. Summarize: purpose, structure (main comps, precomps, folders), formats and frame rates, typography, color palette, recurring animation
   patterns, missing footage or other problems.
4. Record the conventions you found (fonts, colors, naming, timing) with project_notes add_note, one note per convention, skipping any already listed.`),
  );
}
