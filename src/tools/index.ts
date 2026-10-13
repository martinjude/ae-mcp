import { createTools } from "./create.js";
import { animateTools, editTools } from "./edit.js";
import { inspectTools } from "./inspect.js";
import { motionTools } from "./motion.js";
import { projectTools } from "./project.js";
import type { ToolDef } from "./registry.js";
import { batchTools } from "./batch.js";

/** Every tool, in the order clients list them. */
export const allTools: ToolDef[] = [...inspectTools, ...createTools, ...editTools, ...animateTools, ...motionTools, ...projectTools, ...batchTools];
