import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getEngine } from "./engine.js";
import { paths, PROTOCOL, SERVER_NAME, SERVER_VERSION, serverSpec } from "./paths.js";
import { reviveBridge, reviveProblem, reviveSucceeded, waitForHeartbeat } from "./revive.js";

/** Heartbeat the panel writes about once per second. */
export interface PanelHeartbeat {
  protocol: number;
  panelVersion: string;
  aeVersion: string;
  language?: string | null;
  engineVersion: string | null;
  running: boolean;
  time: number;
  startedAt: number | null;
  processed: number;
  errors: number;
  busy: { command: string; since: number } | null;
  project: string | null;
  /** After Effects .app (macOS) or Support Files folder (Windows), panel 0.3+. */
  appPath?: string | null;
}

export type ConnectionState = "connected" | "busy" | "stopped" | "not_responding" | "never_started";

export interface Connection {
  state: ConnectionState;
  panel: PanelHeartbeat | null;
  heartbeatAgeMs: number | null;
  message: string;
  fix?: string;
}

export class BridgeError extends Error {
  constructor(
    public code: string,
    message: string,
    public hint?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const FRESH_MS = 4000;
const OPEN_PANEL = 'In After Effects, open Window > "AE MCP Bridge.jsx" (install it first with `ae-mcp install` if it is not in the Window menu).';

function readJson<T>(file: string): T | null {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
    } catch (e: any) {
      if (e?.code === "ENOENT" && attempt === 2) return null;
      // the panel replaces the file atomically; a missing/partial read is transient
    }
  }
  return null;
}

export function readPanel(): PanelHeartbeat | null {
  return readJson<PanelHeartbeat>(paths.panelHeartbeat);
}

export function connection(): Connection {
  const panel = readPanel();
  if (!panel) {
    return {
      state: "never_started",
      panel: null,
      heartbeatAgeMs: null,
      message: "The After Effects bridge panel has never connected on this machine.",
      fix: `Start After Effects, then: ${OPEN_PANEL}`,
    };
  }
  const age = Date.now() - panel.time;
  if (panel.busy && age < 6 * 60 * 60 * 1000) {
    return { state: "busy", panel, heartbeatAgeMs: age, message: `After Effects is busy running "${panel.busy.command}".` };
  }
  if (age > FRESH_MS) {
    const problem = reviveProblem();
    return {
      state: "not_responding",
      panel,
      heartbeatAgeMs: age,
      message: panel.running
        ? `After Effects has paused the bridge for ${Math.round(age / 1000)}s. It does this while it saves or shows a dialog, and ae-mcp resumes it automatically once After Effects is free again.`
        : `The bridge panel has not responded for ${Math.round(age / 1000)}s.`,
      fix: problem ?? `Make sure After Effects is running and not showing a dialog (Save, Preferences, alerts). If it still doesn't answer, click Stop then Start in the AE MCP Bridge panel (${OPEN_PANEL}).`,
    };
  }
  if (!panel.running) {
    return { state: "stopped", panel, heartbeatAgeMs: age, message: "The bridge panel is open but stopped.", fix: 'Click "Start" in the AE MCP Bridge panel.' };
  }
  return { state: "connected", panel, heartbeatAgeMs: age, message: `Connected to After Effects ${panel.aeVersion}.` };
}

function ensureDirs() {
  for (const d of [paths.bridge, paths.requests, paths.responses, paths.servers, paths.engine, paths.captures]) mkdirSync(d, { recursive: true });
}

function writeAtomic(file: string, data: string) {
  const tmp = `${file}.tmp`;
  // ExtendScript is ES3: U+2028/2029 inside string literals are line terminators there.
  writeFileSync(tmp, data.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029"), "utf8");
  renameSync(tmp, file);
}

let seq = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface CallOptions {
  timeoutMs?: number;
}

/**
 * The current connection, after trying to resume a bridge that After Effects paused (saves and
 * dialogs cancel its script loop). Waits up to `waitMs` for the panel to answer again.
 */
export async function ensureConnected(waitMs = 12_000): Promise<Connection> {
  let conn = connection();
  const deadline = Date.now() + waitMs;
  // A dialog may still be open (e.g. Save a Copy): retry every few seconds until the deadline.
  while (conn.state === "not_responding" && conn.panel?.running && Date.now() < deadline) {
    const r = await reviveBridge(conn.panel, conn.heartbeatAgeMs, true);
    if (r === "unavailable" || r === "denied" || r === "not_needed") break;
    await waitForHeartbeat(readPanel, Math.min(3000, Math.max(0, deadline - Date.now())));
    conn = connection();
  }
  return conn;
}

/** Send one command to After Effects and wait for its result. */
export async function call<T = any>(command: string, args: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
  ensureDirs();
  const conn = await ensureConnected();
  if (conn.state !== "connected" && conn.state !== "busy") {
    throw new BridgeError("NOT_CONNECTED", conn.message, conn.fix);
  }
  if (conn.panel && conn.panel.protocol < PROTOCOL) {
    throw new BridgeError("PANEL_OUTDATED", `The AE MCP Bridge panel (v${conn.panel.panelVersion}) is too old for this server.`, "Run `ae-mcp install`, then close and reopen the panel in After Effects.");
  }

  const engine = getEngine();
  const id = `${Date.now()}-${process.pid}-${String(++seq).padStart(5, "0")}`;
  const reqFile = join(paths.requests, `${id}.json`);
  const resFile = join(paths.responses, `${id}.json`);
  writeAtomic(reqFile, JSON.stringify({ id, protocol: PROTOCOL, engineVersion: engine.version, command, args, sentAt: Date.now() }));

  const timeoutMs = opts.timeoutMs ?? 30_000;
  const started = Date.now();
  let revivedDuringCall = false;
  let delay = 15;
  while (true) {
    if (existsSync(resFile)) {
      const res = readJson<{ ok: boolean; result?: T; error?: { code: string; message: string; hint?: string; details?: unknown; line?: number } }>(resFile);
      if (res) {
        try { unlinkSync(resFile); } catch { /* already gone */ }
        if (res.ok) return res.result as T;
        const e = res.error ?? { code: "UNKNOWN", message: "After Effects returned an error without details." };
        throw new BridgeError(e.code, e.message + (e.line ? ` (engine line ${e.line})` : ""), e.hint, e.details);
      }
    }
    const elapsed = Date.now() - started;
    const unclaimed = existsSync(reqFile);
    if (elapsed > timeoutMs) {
      if (unclaimed) try { unlinkSync(reqFile); } catch { /* claimed meanwhile */ }
      throw new BridgeError(
        "TIMEOUT",
        `After Effects did not answer "${command}" within ${Math.round(timeoutMs / 1000)}s.`,
        unclaimed
          ? "The panel never picked the request up. Check that After Effects is not showing a dialog and that the AE MCP Bridge panel says 'Connected'."
          : "After Effects is still working on it (long render or heavy project). Check After Effects before retrying.",
      );
    }
    // The panel only ticks when AE is idle; if it stopped beating and never claimed our request, try to
    // resume it once (a save may have paused it), then fail fast.
    if (unclaimed && elapsed > 2500) {
      let c = connection();
      if (c.state === "not_responding" && !revivedDuringCall) {
        revivedDuringCall = true;
        c = await ensureConnected();
      }
      if (c.state === "not_responding" || c.state === "stopped" || c.state === "never_started") {
        try { unlinkSync(reqFile); } catch { /* claimed meanwhile */ }
        throw new BridgeError("NOT_CONNECTED", c.message, c.fix);
      }
    }
    await sleep(delay);
    delay = Math.min(delay * 1.5, 120);
  }
}

/* ------------------------------------------------------------------ server presence */

let clientName = "MCP client";
export function setClientName(name: string) {
  clientName = name;
  writeServerHeartbeat();
}

const serverFile = () => join(paths.servers, `${process.pid}.json`);

function writeServerHeartbeat() {
  try {
    ensureDirs();
    writeAtomic(serverFile(), JSON.stringify({ pid: process.pid, client: clientName, serverVersion: SERVER_VERSION, engineVersion: getEngine().version, time: Date.now() }));
  } catch {
    /* non-fatal */
  }
}

/** Resume the bridge in the background after a save or dialog paused it, so it is ready before the next tool call. */
let watching = false;
function watchBridge() {
  if (watching) return;
  const c = connection();
  if (c.state === "connected") return reviveSucceeded();
  if (c.state !== "not_responding" || !c.panel?.running) return;
  watching = true;
  reviveBridge(c.panel, c.heartbeatAgeMs)
    .catch(() => "failed")
    .finally(() => { watching = false; });
}

/** Advertise this server to the panel (it shows "Connected: <client>") and clean stale files. */
export function startPresence() {
  ensureDirs();
  writeInstallInfo();
  cleanupStale();
  writeServerHeartbeat();
  const timer = setInterval(() => {
    writeServerHeartbeat();
    watchBridge();
  }, 3000);
  timer.unref();
  const bye = () => {
    try { unlinkSync(serverFile()); } catch { /* gone */ }
  };
  process.on("exit", bye);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { bye(); process.exit(0); });
}

/** Features of this server's CLI that the panel can rely on (it calls `launch` and `link`). */
export const CLI_FEATURES = ["launch", "link", "permissions", "brief"];

export function writeInstallInfo() {
  try {
    mkdirSync(paths.root, { recursive: true });
    const spec = serverSpec();
    writeFileSync(paths.installInfo, JSON.stringify({ serverPath: spec.args[0], nodePath: spec.command, serverVersion: SERVER_VERSION, features: CLI_FEATURES, time: Date.now() }, null, 2));
    writeFileSync(paths.mcpConfig, JSON.stringify({ mcpServers: { [SERVER_NAME]: spec } }, null, 2));
  } catch {
    /* non-fatal */
  }
}

function cleanupStale() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const dir of [paths.requests, paths.responses, paths.captures]) {
    try {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).mtimeMs < cutoff) unlinkSync(p);
      }
    } catch {
      /* best effort */
    }
  }
  try {
    for (const f of readdirSync(paths.servers)) {
      const p = join(paths.servers, f);
      if (statSync(p).mtimeMs < Date.now() - 60_000) unlinkSync(p);
    }
  } catch {
    /* best effort */
  }
}
