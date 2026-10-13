# ae-mcp — After Effects MCP server

An MCP (Model Context Protocol) server for Adobe After Effects, made of two parts: a small panel that
runs inside After Effects and shows whether the connection is live, and a server that MCP clients
(Claude Code, Claude Desktop and others) launch.

```
MCP client ──stdio──▶ ae-mcp server ──JSON files──▶ AE MCP Bridge panel ──▶ After Effects
 (Claude…)            (Node, this repo)  bridge folder   (ScriptUI, in AE)     (ExtendScript engine)
```

## Setup

```bash
npm install && npm run build
npm link                 # optional: puts the `ae-mcp` command on your PATH
ae-mcp setup             # installs the panel in every After Effects + registers the server with Claude Code
```

`setup` = `install` (copies the panel into every After Effects version it finds) + `link` (registers the
server with Claude Code once, for **every folder**, and removes old per-folder registrations).
Without `npm link`, use `node dist/index.js setup`. If the After Effects folder is read-only, `install`
prints a `sudo cp …` command; you can also install the panel from inside After Effects: **File > Scripts >
Install ScriptUI Panel…**, then pick `jsx/panel/AE MCP Bridge.jsx`.

Then:
1. In After Effects, open **Preferences > Scripting & Expressions** and enable **Allow Scripts to Write Files and Access Network**.
2. Restart After Effects and open **Window > AE MCP Bridge.jsx**. Dock it anywhere.
3. Click **Launch** in the panel. A terminal opens in the project's folder with Claude Code already
   connected to After Effects. Or, in any terminal: `ae-mcp claude` (extra arguments go to `claude`,
   e.g. `ae-mcp claude --continue`).

The panel's dot shows the connection state: **green** when an MCP client is connected, **orange**
while it waits for a client, **red** when it can't write files (the preference above), and **gray**
when the bridge is stopped. It also shows the AE version, the engine version, and a log of commands.
`ae-mcp doctor` checks everything from the terminal, including whether Claude Code is linked.

### Launching an assistant from After Effects

- **Assistant ▾ + Launch**: pick *Claude Code* or *Custom command*, then click Launch. It starts the
  bridge if it is stopped, then opens a terminal window in the saved project's folder (unsaved
  projects use `workingDir` from the config, or your home folder).
- **Start also launches the assistant**: with this checked, the **Start + Launch** button starts the
  bridge and opens the assistant in one click.
- Claude Code starts with every After Effects tool pre-approved except `run_extendscript` and
  `project_file`, which still ask. If the server isn't linked yet, it is loaded for that session only
  (`--mcp-config`).
- **Setup…** shows the client configuration, has a **Link Claude Code** button, and a field for the
  custom command (placeholders `{node}` `{server}` `{mcpConfig}` `{cwd}`, inserted already quoted).
- Optional settings live in `~/Library/Application Support/ae-mcp/config.json`
  (`%APPDATA%\ae-mcp\config.json` on Windows):
  ```json
  { "terminal": "iTerm", "terminalCommand": "open -na Ghostty --args -e {script}",
    "customCommand": "my-agent --mcp-config {mcpConfig}", "workingDir": "~/Motion", "projectContext": true }
  ```
  `ae-mcp launch claude --dry-run` prints what would run.

### Staying connected when After Effects saves

After Effects cancels script panels' timers whenever it shows a modal window: saving (the progress
dialog), Save a Copy, auto-save, alerts, Preferences. The bridge loop is such a timer, so it used to stop
after every save. Now it comes back on its own:
- the ae-mcp server notices the silence within ~3 s and restarts the loop from outside (AppleScript
  `DoScriptFile` on macOS, `AfterFX.exe -r` on Windows), and any tool call waits for it to resume;
- without a running MCP client, hovering the panel restarts the loop (so does Stop then Start).

On macOS the first resume asks permission to let your terminal control After Effects. `ae-mcp setup`
asks it up front; `ae-mcp allow-resume` asks again, and `ae-mcp doctor` shows the status.

### Permissions per project

Choose how much Claude Code may do without asking, per project, from the panel's **Permissions** menu,
or with `ae-mcp permissions <mode> [--aep FILE | --dir DIR]`:

| Mode | What runs without asking |
|---|---|
| `ask` | Nothing: Claude Code asks before every After Effects tool. |
| `standard` (default) | Every After Effects tool except `run_extendscript` and `project_file` (open/new/save as). |
| `all` | Every After Effects tool. |
| `yolo` | Everything, including shell commands and file edits (Claude Code `bypassPermissions`). |

The mode is stored in the project's `.claude/settings.json` (only the `after-effects` rules and the bypass
setting are changed; your own rules stay). Launch applies it. Unsaved projects and new ones use the
default: `ae-mcp permissions <mode> --default` (or the menu while no project is saved). Models can't change
these settings: there is deliberately no tool for it.

### Project brief: style, rhythm and everything Claude should know

Click **Brief…** in the panel (or `ae-mcp brief --set style="…" --set bpm=124`) to describe the project:
**Style & look**, **Rhythm & timing** (with an optional tempo in BPM, so Claude can place keyframes on
beats: 1 beat = 60/BPM s), **Brand**, **Audience & tone**, **Delivery** and **Instructions for Claude**.
It is saved at the top of the project's `.claude/CLAUDE.md`, which Claude Code reads at the start of every
session; `ae_status` also returns it to other MCP clients. When you tell Claude about the style or rhythm
in chat, it saves that with `project_notes` (`set_brief`). You can also edit the brief block in the file;
extra `###` sections you add are kept.

### Project memory: the `.claude` folder

When the server works with a **saved** project, it creates a `.claude` folder next to the `.aep`:

| File | What it holds |
|---|---|
| `.claude/CLAUDE.md` | Your **Project brief**, a generated snapshot (comps, sizes, fps, composition markers and audio, fonts and colors in use, missing footage, render queue), working rules, and **Notes** for conventions and decisions. Claude Code loads it automatically when started in that folder. |
| `.claude/settings.json` | The project's permission mode (see above); `standard` when first created. Your own rules are kept. |
| `.claude/skills/after-effects/SKILL.md` | The cookbook as a Claude Code skill, regenerated when ae-mcp is upgraded. |

ae-mcp only rewrites the snapshot block of `CLAUDE.md` (and the brief block when you save the brief);
everything else is yours. The model records
conventions with `project_notes` (`add_note`), and `ae_status` returns the notes to any MCP client.
Turn it off with `"projectContext": false` in `config.json` or `AEMCP_PROJECT_CONTEXT=0`.

## Staying compatible with new After Effects versions

- **The panel is thin and version-agnostic.** It only passes JSON back and forth. All After Effects
  logic (the *engine*, `jsx/lib/*.jsx`) ships with the server and is hot-loaded by the panel, named
  by content hash. Updating the server updates After Effects on the next call, with no panel
  reinstall and no AE restart.
- **New AE versions:** run `install` again after installing a new version. It finds every
  `Adobe After Effects *` folder, including future ones. `doctor` flags any AE version whose panel is
  outdated or missing.
- **Features are detected at runtime** (`ae_status` → `capabilities`), not tied to version numbers.
  For example, track mattes use `setTrackMatte` on AE 2023+ and fall back to the legacy API on
  older versions.
- **Localization-proof:** properties and effects are resolved by internal match names, with English
  aliases. Tools work the same in French, German, Japanese and other localized versions.
- **The protocol is versioned**, so a server that is newer than the panel asks you to reinstall it.
- `run_extendscript` covers any API that no tool wraps yet.

## Built for smaller models

- **45 focused tools** with plain-language descriptions, enums, defaults and examples. The server
  also sends usage instructions at initialization, the resource `ae-mcp://guide` holds a cookbook, and
  4 MCP prompts (`review_composition`, `animate_title`, `lower_third`, `explain_project`) appear as slash
  commands in Claude Code (`/mcp__after-effects__review_composition`).
- **Lenient inputs:** `"100"`, `"[960,540]"`, `"true"`, `"#FF8800"`, `"white"`, `[255,128,0]`,
  `"12f"`, `"0:00:01:15"`, `"easy ease"` and layer names in any case are all accepted.
- **Smart defaults:** comp omitted → active comp (or the last used one); layer omitted → the
  selected layer; text is centered with its anchor at its visual center; `quick_animate` ends on
  the layer's current values.
- **Errors that teach:** each error has a code, a message, and a hint that lists the valid options
  ("Did you mean: Title? Layers: 1: Title | 2: BG", the available property paths, close effect names).
- **Feedback loops:** `capture_frame` returns an image of the comp, so the model can see what it
  made; `frames: 6` returns a contact sheet across the work area to judge motion in one look. `set_expression` evaluates the expression and reports errors. `apply_effect` returns every
  parameter with its name and value.
- **Fewer round trips:** `batch` runs up to 50 tool calls in one request and one undo step; every
  operation is validated (with the same lenient coercion) before anything runs.
- **Safe:** each tool call is one undo step (`undo` reverts it). `project_file` refuses to discard
  unsaved work unless told to. `AEMCP_READONLY=1` exposes only the inspection tools, and
  `AEMCP_DISABLE=scripting,render` hides tool groups.

## Tools

| Group | Tools |
|---|---|
| Status / inspect | `ae_status`, `get_selection`, `get_project`, `get_composition`, `get_layer`, `get_properties`, `list_effects`, `list_fonts`, `capture_frame` |
| Create | `create_composition`, `add_text_layer`, `add_shape_layer`, `add_solid_layer`, `add_null_layer`, `add_adjustment_layer`, `add_camera_layer`, `add_light_layer`, `import_file`, `add_project_item_to_comp` |
| Edit | `set_composition`, `set_layer`, `layer_operation`, `precompose_layers`, `set_property`, `update_text`, `add_mask`, `add_marker`, `edit_shape`, `arrange_layers`, `batch`, `undo` |
| Animate | `set_keyframes`, `remove_keyframes`, `set_expression`, `quick_animate`, `text_animator`, `edit_keyframes` |
| Effects | `apply_effect`, `manage_effect`, `layer_styles` |
| Project / render | `manage_project_item`, `project_file`, `project_notes`, `render_composition` |
| Advanced | `run_extendscript` |

Highlights of the motion tools:
- `text_animator`: per-character / word / line animators with range selectors, or presets
  (`cascade_in`, `blur_in`, `word_by_word`, `random_fade`, `tracking_expand`, `scale_up`; `reverse` animates out).
- `edit_keyframes`: easing on existing keys (named, CSS `cubic-bezier` arrays or names like `ease_out_expo`,
  explicit speed/influence), interpolation, roving, and retiming (shift, scale, fit to a duration, reverse).
  Without `property` it edits the keyframes selected in After Effects.
- `edit_shape`: repeater, offset paths, round corners, wiggle paths, zig zag, twist, pucker & bloat, merge
  and trim paths, fills/strokes and gradients, plus adding shapes to existing layers. (Gradient colors can't
  be set from scripts; After Effects keeps the default ramp.)
- `layer_styles`: drop/inner shadow, outer/inner glow, bevel & emboss, satin, color/gradient overlay, stroke,
  added through the Layer Styles commands, so it works in any AE language.
- `arrange_layers`: align, center, distribute, fit to the comp, stagger and sequence.

## Roadmap

Ideas not built yet, roughly by value:
- Launch/link for more clients: opencode (`OPENCODE_CONFIG`), Codex CLI and Gemini CLI (`mcp add`), Claude Desktop.
- Background renders through `aerender`, with MCP progress notifications, so After Effects stays usable.
- Render queue management (list, reorder, statuses, output module settings).
- Essential Graphics: add properties to the panel, export `.mogrt`.
- Footage: replace, interpret (fps, alpha, loop), relink missing files, collect/reduce project.
- `.ffx` animation presets: browse the preset folders and apply them.
- A prompt box in the panel that runs headless `claude -p` and shows the answer in After Effects.
- Dynamic `ae://` resources (project tree, comp details), and audio-to-keyframes.

## Development

```bash
npm test            # build + ES3 lint of the ExtendScript + end-to-end test with a simulated panel
npm run test:live   # runs every tool in a real After Effects (panel open), in a throwaway comp; removes
                    # every item it created. AEMCP_PROJECT_CONTEXT=0 avoids writing .claude next to your project
```

- The engine (`jsx/lib`) must stay **ES3** and ASCII-only (no `let`/`const`, arrow functions, `JSON`,
  `Array#forEach`, …). `npm run check:jsx` enforces this and checks that every tool maps to an
  engine command.
- Edits to `jsx/lib` reach After Effects on the next tool call; there's no need to restart AE or the
  server.
- To add a tool, register a command in `jsx/lib` with `L.register("name", { undo: true }, fn)`, then
  add a `ToolDef` with the same name in `src/tools`.
- Bridge folder: `~/Library/Application Support/ae-mcp/bridge` (macOS) or `%APPDATA%\ae-mcp\bridge`
  (Windows). Override it with `AEMCP_HOME`.
