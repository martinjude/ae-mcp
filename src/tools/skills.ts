import { z } from "zod";
import { BridgeError } from "../bridge.js";
import { allSkills, getSkill } from "../skills.js";
import { fail, ok, type ToolDef } from "./registry.js";

export const skillTools: ToolDef[] = [
  {
    name: "get_skill",
    title: "After Effects skills",
    category: "inspect",
    readOnly: true,
    description:
      "Recipes for After Effects techniques (texturing, 3D scenes, project cleanup, expressions, kinetic type, UI motion) and for driving " +
      "the user's installed scripts and plugins (AECrack, Duik, Overlord, Impulse, CRT Kit, DitherKit), plus the user's own skills. " +
      "Call without `name` to list them; with `name` to read one BEFORE using that technique or plugin.",
    input: { name: z.string().optional().describe("Skill name from the list.") },
    handler: async (a) => {
      try {
        if (!a.name) {
          const skills = allSkills();
          return ok({
            skills: skills.filter((s) => s.available).map((s) => ({ name: s.name, description: s.description, source: s.source })),
            notInstalled: skills.filter((s) => !s.available).map((s) => `${s.name} (needs ${s.requires.join(" or ")})`),
          });
        }
        const s = getSkill(a.name);
        if (!s) throw new BridgeError("SKILL_NOT_FOUND", `No skill named '${a.name}'.`, `Available: ${allSkills().filter((x) => x.available).map((x) => x.name).join(", ")}`);
        const head = s.available ? "" : `NOTE: this skill needs ${s.requires.join(" or ")}, which was not found on this machine.\n\n`;
        return { content: [{ type: "text", text: head + s.content }] };
      } catch (e) {
        return fail(e);
      }
    },
  },
];
