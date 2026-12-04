# ae-mcp — After Effects MCP server

An MCP (Model Context Protocol) server for Adobe After Effects, made of two parts: a dockable panel
inside After Effects (**AE MCP**: a studio console, Claude Code in a terminal tab and comments, with
project memory, skills and Bit, an 8-bit mascot), and a server that MCP clients (Claude Code, Claude Desktop and others) launch.

```
MCP client ──stdio──▶ ae-mcp server ──JSON files──▶ AE MCP panel (CEP) ──evalScript──▶ After Effects
 (Claude…)            (Node, this repo)  bridge folder   watches the folder      (ExtendScript engine)
```

## What's new in 0.5

- **A real panel (CEP) with three tabs**, in the same look as the Illustrator MCP panel (near-black cards,
  pill buttons, Geist type, red as the only accent). *Studio*: session (new or resumed conversation,
  permissions), memory (brief, notes, skills), tools, connection and the activity log. *Claude*: Claude Code
  running inside the panel (xterm.js + node-pty), with one-click prompts (Do the comments, Review this comp,
  Animate selection, Clean the project...). *Comments*: pin requests on what is selected in After Effects.
- **Smooth cursor.** The old ScriptUI panel ran a script on After Effects' main thread every 150 ms to poll for
  requests, which made the cursor, hovers and drags feel like something sat on top of After Effects. The new
  panel waits in its own Node.js (fs.watch) and only asks After Effects to run a script when Claude sends a
  command. It also keeps running through saves and dialogs, so nothing needs "reviving".
- **Comments** on comps, layers, properties and keyframes for Claude to work on (see below).
- **Skills**: texturing, 3D scenes, project cleanup, expressions, kinetic type, UI motion, and recipes for your
  own tools (AECrack, Duik, Overlord, Impulse, CRT Kit, DitherKit). Add your own from the panel.
- **Plan mode is for direction**: while planning, Claude can look (inspect, capture frames, read comments and
  skills) but edits and scripts are refused automatically, so you never get a permission prompt mid-plan.
  Outside plan mode, every After Effects tool runs without asking by default (`all`).
- **Bit**, the 8-bit robo-skull shared with the Illustrator MCP panel, shows what Claude is doing: HUD scan
  while thinking, a checklist in plan mode, a target reticle while it inspects, a guitar shred while it
  edits, a pixel progress bar while After Effects renders, a red "!" when it needs you, rock horns when a
  turn is done. Its eyes follow your cursor; hover, click, pet or drag it, and try typing `rock` or `a7x`.
  The line under the header says the same in color (red thinking, white planning, cyan inspecting, amber
  editing, green rendering and done).

## Setup

```bash
npm install && npm run build
npm link                 # optional: puts the `ae-mcp` command on your PATH
ae-mcp setup             # installs the AE MCP panel + registers the server with Claude Code
```

`setup` = `install` + `link` (registers the server with Claude Code once, for **every folder**, and removes
old per-folder registrations). Without `npm link`, use `node dist/index.js setup`.

`install` links `panel/` into `~/Library/Application Support/Adobe/CEP/extensions/com.aemcp.panel` (`--copy`
copies it instead), enables unsigned panels (`PlayerDebugMode`) and removes the old ScriptUI panel (if After
Effects' folder is read-only it prints the `sudo rm` to run). `install --scriptui` installs the legacy ScriptUI
panel instead.

Then:
1. Restart After Effects and open **Window > Extensions > AE MCP**. Dock it anywhere.
2. Click **▶ Start in Claude tab** in *Studio* (pick *Resume last* under *Conversation* to continue the last
   one), or open the **Claude** tab: Claude Code starts in the project's folder, already connected, with your
   brief, notes, comments and skills. **Terminal** opens it in Terminal.app instead.
   Or, in any terminal: `ae-mcp claude` (extra arguments go to `claude`, e.g. `ae-mcp claude --continue`).

### Comments for Claude

Select something in After Effects (a composition, layers, properties or keyframes, or project items), open
the **Comments** tab and write what should change, then **+ Comment** (⌘↩). The composer reads the selection
when the tab opens and when you start typing; **↻ Use selection** reads it again (never on a timer, so After
Effects isn't disturbed). The comment remembers the comp, the layer ids, the property paths, the selected
keyframe times and the playhead; click a comment to put all of that back on screen.
Claude sees open comments in `ae_status`, gets their targets with `list_comments` (current names, even if
layers were renamed or moved), does the work and resolves each one with `resolve_comment` and a summary.
**Send to Claude →** asks it to work through them. Stored in `.claude/comments.json`
next to the project (`ae-mcp comments ...` from a terminal).

### Skills

`get_skill` (and `ae-mcp://skills/<name>`) serves recipes; enabled skills are also copied into the project's
`.claude/skills/` so Claude Code loads them on demand. Bundled: `texturing`, `3d-scenes`, `project-cleanup`,
`expressions-toolkit`, `kinetic-type`, `ui-motion`, `aecrack`, `duik-rigging`, `overlord-handoff`,
`impulse-physics`, `crt-dither-looks`. A skill can declare `requires: <path>, <path>` (with `~` and `*`): it is
only offered when that script or plugin is installed. Your own skills live in
`~/Library/Application Support/ae-mcp/skills/<name>/SKILL.md` (Skills… > New skill in the panel), apply to
every project, and replace a bundled skill with the same name. Turn skills on or off per project in the panel.

The status card's dot shows the connection state: **green** when an MCP client is connected, **amber**
while it waits for a client, **red** when something is wrong, and **gray** when the bridge is stopped.
Bit and the card's activity line say what Claude is doing and
whether you should keep your hands off (see [Working alongside Claude](#working-alongside-claude)), then
the AE version, the engine version, and a log of commands in plain words.
`ae-mcp doctor` checks everything from the terminal, including whether Claude Code is linked.

### Launching an assistant from After Effects

- **Assistant ▾ + Launch**: pick *Claude Code* or *Custom command*, then click Launch. It starts the
  bridge if it is stopped, then opens a terminal window in the saved project's folder (unsaved
  projects use `workingDir` from the config, or your home folder).
- **Start also launches the assistant**: with this checked, the **Start + Launch** button starts the
  bridge and opens the assistant in one click.
- Claude Code starts with every After Effects tool pre-approved except `run_extendscript` and
  `project_file`, which still ask. If the server isn't linked yet, it is loaded for that session only
  (`--mcp-config`). It also loads `claude-settings.json` from the ae-mcp settings folder (`--settings`):
  hooks that tell the panel when Claude starts and finishes a turn or waits for you. Nothing is written
  into the project for this.
- **Setup…** shows the client configuration, has a **Link Claude Code** button, and a field for the
  custom command (placeholders `{node}` `{server}` `{mcpConfig}` `{cwd}`, inserted already quoted).
- Optional settings live in `~/Library/Application Support/ae-mcp/config.json`
  (`%APPDATA%\ae-mcp\config.json` on Windows):
  ```json
  { "terminal": "iTerm", "terminalCommand": "open -na Ghostty --args -e {script}",
    "customCommand": "my-agent --mcp-config {mcpConfig}", "workingDir": "~/Motion", "projectContext": true }
  ```
  `ae-mcp launch claude --dry-run` prints what would run.

### Staying connected when After Effects saves (legacy ScriptUI panel)

The AE MCP panel isn't affected: it waits in its own process and After Effects simply runs the next command once
the dialog closes. With the old ScriptUI panel: After Effects cancels script panels' timers whenever it shows a modal window: saving (the progress
dialog), Save a Copy, auto-save, alerts, Preferences. The bridge loop is such a timer, so it used to stop
after every save. Now it comes back on its own:
- any tool call notices the silence and restarts the loop from outside (AppleScript `DoScriptFile` on
  macOS, `AfterFX.exe -r` on Windows), then waits for it to resume;
- while Claude is mid-task (a tool call in the last 2 minutes, or a turn in progress), the server also does
  this in the background once the panel has been silent for 6 s, so the next call doesn't wait. When
  Claude is idle it leaves After Effects alone, so a Save a Copy dialog you keep open isn't poked from outside;
- hovering the panel restarts the loop (so does Stop then Start), and after a resume the panel re-enables
  and redraws itself in case the modal window left it unclickable.

On macOS the first resume asks permission to let your terminal control After Effects. `ae-mcp setup`
asks it up front; `ae-mcp allow-resume` asks again, and `ae-mcp doctor` shows the status.

### Permissions per project

Choose how much Claude Code may do without asking, per project, from the panel's **Permissions** menu,
or with `ae-mcp permissions <mode> [--aep FILE | --dir DIR]`:

| Mode | What runs without asking |
|---|---|
| `ask` | Nothing: Claude Code asks before every After Effects tool. |
| `standard` | Every After Effects tool except `run_extendscript` and `project_file` (open/new/save as). |
| `all` (default) | Every After Effects tool. |
| `yolo` | Everything, including shell commands and file edits (Claude Code `bypassPermissions`). |

In **plan mode** (Shift+Tab in Claude Code) a `PreToolUse` hook lets the tools that only look run without asking
and refuses the others (edits, `run_extendscript`, `project_file`, renders) with a reason, so planning stays about
direction and never interrupts you with a permission prompt. Saving the brief and replying to comments stay allowed.

The mode is stored in the project's `.claude/settings.json` (only the `after-effects` rules and the bypass
setting are changed; your own rules stay). Launch applies it. Unsaved projects and new ones use the
default: `ae-mcp permissions <mode> --default` (or the menu while no project is saved). Models can't change
these settings: there is deliberately no tool for it.

### Project brief: style, rhythm and everything Claude should know

Click **Brief** in *Studio > Memory* (or `ae-mcp brief --set style="…" --set bpm=124`) to describe the project:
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
**CLAUDE.md** in *Studio > Memory* shows the notes (edit, add or empty one to delete it) and the snapshot;
`ae-mcp notes [--add TEXT]` does the same from a terminal.
Turn it off with `"projectContext": false` in `config.json` or `AEMCP_PROJECT_CONTEXT=0`.

## Working alongside Claude

**What Claude is doing, and when to keep your hands off.** After Effects runs one script at a time on its
main thread: during a command it is frozen, between commands it is yours. The panel tells you which is which:

| Bit | Panel says | Your move |
|---|---|---|
| shreds its guitar (amber line) | *Keyframing Title > Position (3 keys)…* | Hands off for a moment: it is editing. |
| target reticle (cyan line) | *Looking at 6 frames…* | It is only looking. |
| progress bar (green line) | *Rendering (After Effects is busy until it finishes)…* | Wait: After Effects is rendering. |
| HUD scan (red line) | *Thinking… 1m 05s* | It may change that comp any second: work in another comp or wait. |
| jaw drops, red "!" | *Needs you: ...permission...* | Approve or answer in the Claude tab. After Effects is yours meanwhile. |
| rock horns (green sweep) | *Done! Your turn.* | Your turn. |
| dozing / idle | *Ready* | Work freely. |

Sessions started from the panel's **Launch** button or `ae-mcp claude` know exactly when a turn starts and
ends (Claude Code hooks: `UserPromptSubmit`, `Stop`, `Notification`). Other clients fall back to "a command
in the last 20 s". Every request carries a plain-language label ("Copying "Click" onto Button 1, Button 2"),
which is also what the log shows. Untick **Animations** (Studio > Connection) for still frames. The legacy
ScriptUI panel's robot frames ship with the server (written to `bridge/sprites`), like the engine.

**If you switch compositions while Claude works**, its next commands that don't name a comp keep going to
the comp it was working in (with a warning telling it you switched), instead of landing in yours. After 90 s
without a command, the active comp is the default again.

**Keyframes on frames.** Every keyframe, layer in/out point, marker and stagger step lands on the comp's frame
grid, so you can line things up by hand afterwards. When a time had to move ("0.5 s" at 25 fps is frame 12.5),
the result says so, so the model learns to think in frames. `get_layer` flags keys left between frames
(`offFrame`), and `edit_keyframes {snap_to_frames: true}` moves them onto frames.

**Layers only as long as they are seen.** `quick_animate` trims a layer when an entrance starts after its in
point or an exit ends before its out point (`trim_layer: false` keeps it). `layer_operation {operation:
"trim_to_visible"}` trims any layers to the frames where they are visible (opacity, scale, inside the frame),
keeping the frame before they appear and the one after they disappear, like Alt+[ / Alt+] on the keys.
`get_layer` reports when a layer is visible and suggests the trim.

**Motion references: animate it once, Claude copies it.** For motions you care about (a UI click, an entrance
from off-screen, a transition), animate one example by hand in a comp named **Motion References** (one layer per
motion, named after it; a layer marker can describe it). `ae_status` and the project snapshot list them, and
`copy_animation {from_layer: "Click", layers: ["Button"]}` applies them: transform values adapt to each target
(offsets for position/rotation, proportional scale/opacity), easing and timing are kept, effects are added if
missing, with `stagger`, `speed`/`duration` and `rest: "start"` for exits. Claude suggests making a reference
when you want a specific motion that none covers; the `/mcp__after-effects__motion_references` prompt sets
up the comp with placeholders for you to animate.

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

- **50 focused tools** with plain-language descriptions, enums, defaults and examples. The server
  also sends usage instructions at initialization, the resource `ae-mcp://guide` holds a cookbook, and
  5 MCP prompts (`review_composition`, `animate_title`, `lower_third`, `explain_project`, `motion_references`)
  appear as slash commands in Claude Code (`/mcp__after-effects__review_composition`).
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
| Animate | `set_keyframes`, `remove_keyframes`, `set_expression`, `quick_animate`, `text_animator`, `edit_keyframes`, `copy_animation` |
| Effects | `apply_effect`, `manage_effect`, `layer_styles` |
| Project / render | `manage_project_item`, `project_file`, `project_notes`, `render_composition` |
| Advanced | `run_extendscript` |

Highlights of the motion tools:
- `text_animator`: per-character / word / line animators with range selectors, or presets
  (`cascade_in`, `blur_in`, `word_by_word`, `random_fade`, `tracking_expand`, `scale_up`; `reverse` animates out).
- `edit_keyframes`: easing on existing keys (named, CSS `cubic-bezier` arrays or names like `ease_out_expo`,
  explicit speed/influence), interpolation, roving, retiming (shift, scale, fit to a duration, reverse) and
  `snap_to_frames`. Without `property` it edits the keyframes selected in After Effects.
- `copy_animation`: copies a layer's animation onto other layers, adapted to each one (motion references).
- `layer_operation trim_to_visible`: cuts layers to the frames where they are actually visible.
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
- Activity hooks for sessions not started by ae-mcp (an opt-in `ae-mcp hooks` that adds them to the user settings).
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
  add a `ToolDef` with the same name in `src/tools`, and a label for the panel in `src/activity.ts`.
- Engine code that writes times goes through `L.snapTime` (frame grid); in points through `L.setInOut`
  (After Effects 2026 drags the out point along when a synthetic layer's in point changes).
- The panel lives in `panel/` (CEP: `index.html`, `css/panel.css` the design tokens, `js/panel.js` bridge + state,
  `console.js` Studio tab, `agent.js` Claude tab, `comments.js` Comments tab, `mascot.js` + `bit-sprites.js` Bit on
  a canvas). Fonts (Geist, Geist Mono) and xterm are copied into `panel/vendor` by `scripts/vendor.mjs`. Debug it in Chrome at `localhost:8092`
  (`panel/.debug`); reload with right-click > Reload. `dist/pty-host.js` runs Claude in a pseudo-terminal with
  the user's Node (node-pty, python3 fallback).
- The legacy ScriptUI panel's robot lives in `src/sprites.ts` (20x16 pixel grids).
- `dist/hook.js` is the Claude Code hook (kept free of MCP imports so it starts fast); it writes
  `bridge/sessions/<session>.json` and answers `PreToolUse` in plan mode (read-only tools come from `readonly-tools.json`).
- Bridge folder: `~/Library/Application Support/ae-mcp/bridge` (macOS) or `%APPDATA%\ae-mcp\bridge`
  (Windows). Override it with `AEMCP_HOME`.