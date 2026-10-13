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
node dist/index.js install      # copies the panel into every After Effects version it finds
```

If the After Effects folder is read-only, `install` prints a `sudo cp …` command. You can also install
the panel from inside After Effects: **File > Scripts > Install ScriptUI Panel…**, then pick
`jsx/panel/AE MCP Bridge.jsx`.

Then:
1. In After Effects, open **Preferences > Scripting & Expressions** and enable **Allow Scripts to Write Files and Access Network**.
2. Restart After Effects and open **Window > AE MCP Bridge.jsx**. Dock it anywhere.
3. Register the server with your client. `node dist/index.js config` prints the exact commands. For example:
   ```bash
   claude mcp add after-effects -- node /absolute/path/to/ae-mcp/dist/index.js
   ```

The panel's dot shows the connection state: **green** when an MCP client is connected, **orange**
while it waits for a client, **red** when it can't write files (the preference above), and **gray**
when the bridge is stopped. It also shows the AE version, the engine version, and a log of commands.
`node dist/index.js doctor` checks everything from the terminal.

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

- **37 focused tools** with plain-language descriptions, enums, defaults and examples. The server
  also sends usage instructions at initialization, and the resource `ae-mcp://guide` holds a cookbook.
- **Lenient inputs:** `"100"`, `"[960,540]"`, `"true"`, `"#FF8800"`, `"white"`, `[255,128,0]`,
  `"12f"`, `"0:00:01:15"`, `"easy ease"` and layer names in any case are all accepted.
- **Smart defaults:** comp omitted → active comp (or the last used one); layer omitted → the
  selected layer; text is centered with its anchor at its visual center; `quick_animate` ends on
  the layer's current values.
- **Errors that teach:** each error has a code, a message, and a hint that lists the valid options
  ("Did you mean: Title? Layers: 1: Title | 2: BG", the available property paths, close effect names).
- **Feedback loops:** `capture_frame` returns an image of the comp, so the model can see what it
  made. `set_expression` evaluates the expression and reports errors. `apply_effect` returns every
  parameter with its name and value.
- **Safe:** each tool call is one undo step (`undo` reverts it). `project_file` refuses to discard
  unsaved work unless told to. `AEMCP_READONLY=1` exposes only the inspection tools, and
  `AEMCP_DISABLE=scripting,render` hides tool groups.

## Tools

| Group | Tools |
|---|---|
| Status / inspect | `ae_status`, `get_project`, `get_composition`, `get_layer`, `get_properties`, `list_effects`, `list_fonts`, `capture_frame` |
| Create | `create_composition`, `add_text_layer`, `add_shape_layer`, `add_solid_layer`, `add_null_layer`, `add_adjustment_layer`, `add_camera_layer`, `add_light_layer`, `import_file`, `add_project_item_to_comp` |
| Edit | `set_composition`, `set_layer`, `layer_operation`, `precompose_layers`, `set_property`, `update_text`, `add_mask`, `add_marker`, `undo` |
| Animate | `set_keyframes`, `remove_keyframes`, `set_expression`, `quick_animate` |
| Effects | `apply_effect`, `manage_effect` |
| Project / render | `manage_project_item`, `project_file`, `render_composition` |
| Advanced | `run_extendscript` |

## Development

```bash
npm test            # build + ES3 lint of the ExtendScript + end-to-end test with a simulated panel
npm run test:live   # runs every tool in a real After Effects (panel open), in a throwaway comp it deletes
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
