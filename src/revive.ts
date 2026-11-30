import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PanelHeartbeat } from "./bridge.js";
import { paths } from "./paths.js";

/*
 * After Effects cancels script tasks scheduled with app.scheduleTask whenever it shows a modal
 * window: the progress dialog while saving, Save a Copy, alerts, preferences... The panel's bridge
 * loop is such a task, so after a save the panel still says "running" but nothing answers.
 * Inside After Effects nothing runs until something calls a script again, so we restart the loop
 * from outside: AppleScript DoScriptFile on macOS, `AfterFX.exe -r` on Windows.
 */

export type ReviveResult = "revived" | "not_needed" | "unavailable" | "denied" | "failed" | "throttled";

/** Script run inside After Effects: restarts the panel's loop (works with older panels too). */
const REVIVE_JSX = `// ae-mcp: restart the AE MCP Bridge loop after After Effects paused it (saving, dialogs). Safe to delete.
(function () {
    var B = $.global.AEMCP_BRIDGE;
    if (!B || !B.running) return "no-bridge";
    if (typeof $.global.AEMCP_revive === "function") return $.global.AEMCP_revive("external");
    if (typeof $.global.AEMCP_tick !== "function") return "no-bridge";
    try { if (B.taskId) app.cancelTask(B.taskId); } catch (e) {}
    B.taskId = app.scheduleTask("AEMCP_tick()", 150, true);
    return "restarted";
})();
`;

interface ReviveState {
  time: number;
  attempts: number;
  pid: number;
  denied?: boolean;
  message?: string;
  /** Outcome of the last attempt (osascript output or error), for `ae-mcp doctor`. */
  last?: string;
}

const stateFile = () => join(paths.bridge, "revive.json");
/** Wait before the next attempt, by attempts already made (shared by every ae-mcp server). */
const GAPS_MS = [0, 3_000, 6_000, 15_000, 30_000];

function readState(): ReviveState | null {
  try { return JSON.parse(readFileSync(stateFile(), "utf8")); } catch { return null; }
}
function writeState(s: ReviveState) {
  try { mkdirSync(paths.bridge, { recursive: true }); writeFileSync(stateFile(), JSON.stringify(s)); } catch { /* best effort */ }
}

/** Last revive problem worth telling the user about (e.g. macOS automation permission denied). */
export function reviveProblem(): string | null {
  const s = readState();
  return s?.denied ? s.message ?? null : null;
}

/** The running After Effects app: from the panel heartbeat, checked against the process list. */
function runningApp(panel: PanelHeartbeat | null): string | null {
  if (process.platform === "darwin") {
    const r = spawnSync("/bin/ps", ["-axo", "comm="], { encoding: "utf8", timeout: 5000 });
    const apps = (r.stdout ?? "").split("\n").map((l) => l.trim()).filter((l) => /\/Contents\/MacOS\/After Effects$/.test(l)).map((l) => l.replace(/\/Contents\/MacOS\/After Effects$/, ""));
    if (!apps.length) return null;
    return panel?.appPath && apps.includes(panel.appPath) ? panel.appPath : apps[0];
  }
  if (process.platform === "win32") {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", "(Get-Process AfterFX -ErrorAction SilentlyContinue | Select-Object -First 1).Path"], { encoding: "utf8", timeout: 10_000 });
    const exe = (r.stdout ?? "").trim();
    return exe && existsSync(exe) ? exe : null;
  }
  return null;
}

function run(cmd: string, args: string[], shell = false): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { shell, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: 1, out: String(e.message) }); });
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }); });
  });
}

/**
 * Restart the panel's loop when the heartbeat is stale but the panel says it is running.
 * Attempts are shared by every ae-mcp server on the machine and back off (3 s ... 30 s) while
 * After Effects is still busy with a dialog. `urgent` (a tool call is waiting) retries every 3 s.
 */
export async function reviveBridge(panel: PanelHeartbeat | null, ageMs: number | null, urgent = false): Promise<ReviveResult> {
  // The CEP panel (host "cep") keeps running through dialogs and saves: nothing to revive.
  if (!panel || !panel.running || panel.busy || (panel as any).host === "cep" || ageMs === null || ageMs < 4000) return "not_needed";
  const prev = readState();
  if (prev?.denied && Date.now() - prev.time < 10 * 60_000) return "denied"; // retry later: the user may have allowed it since
  const recent = prev && Date.now() - prev.time < 5 * 60_000 ? prev.attempts : 0;
  let gap = GAPS_MS[Math.min(recent, GAPS_MS.length - 1)];
  if (urgent) gap = Math.min(gap, GAPS_MS[1]);
  if (prev && Date.now() - prev.time < gap) return "throttled";
  const attempts = recent + 1;
  writeState({ time: Date.now(), attempts, pid: process.pid });

  mkdirSync(paths.bridge, { recursive: true });
  const script = join(paths.bridge, "revive.jsx");
  try { if (!existsSync(script) || readFileSync(script, "utf8") !== REVIVE_JSX) writeFileSync(script, REVIVE_JSX, "utf8"); } catch { /* read-only? */ }

  let res: { code: number; out: string };
  const custom = process.env.AEMCP_REVIVE_COMMAND; // tests and unusual setups
  if (custom) res = await run(custom.replace(/\{script\}/g, JSON.stringify(script)), [], true);
  else {
    const app = runningApp(panel);
    if (!app) return "unavailable";
    if (process.platform === "darwin") {
      res = await run("/usr/bin/osascript", ["-e", "with timeout of 20 seconds", "-e", `tell application ${JSON.stringify(app)} to DoScriptFile ${JSON.stringify(script)}`, "-e", "end timeout"]);
    } else {
      res = await run(app, ["-r", script]);
    }
  }
  if (res.code !== 0 && /-1743|not authori[sz]ed|Not allowed to send/i.test(res.out)) {
    writeState({
      time: Date.now(), attempts, pid: process.pid, denied: true,
      message: "macOS blocked ae-mcp from asking After Effects to resume the bridge. Allow your terminal app under System Settings > Privacy & Security > Automation > Adobe After Effects, or click Stop then Start in the panel after saving.",
    });
    return "denied";
  }
  writeState({ time: Date.now(), attempts, pid: process.pid, last: `${res.code === 0 ? "ok" : `exit ${res.code}`}: ${res.out.trim().slice(0, 300)}` });
  return res.code === 0 ? "revived" : "failed";
}

/** Wait until the panel heartbeat is fresh again (or the timeout passes). */
export async function waitForHeartbeat(read: () => PanelHeartbeat | null, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const p = read();
    if (p && Date.now() - p.time < 2000) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

/** Reset the back-off after the bridge is healthy again. */
export function reviveSucceeded() {
  const s = readState();
  if (s && !s.denied && s.attempts) writeState({ ...s, attempts: 0 });
}

/**
 * Ask macOS for the Automation permission now (a no-op script in After Effects), so the prompt
 * shows up during setup instead of after the user's first save.
 */
export async function primeAutomation(): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== "darwin") return { ok: true, message: "Not needed on this system." };
  const app = runningApp(null);
  if (!app) return { ok: false, message: "After Effects is not running; start it and run `ae-mcp allow-resume`." };
  const res = await run("/usr/bin/osascript", ["-e", "with timeout of 60 seconds", "-e", `tell application ${JSON.stringify(app)} to DoScript "void 0"`, "-e", "end timeout"]);
  if (res.code === 0) {
    const s = readState();
    if (s?.denied) writeState({ ...s, denied: false, attempts: 0 });
    return { ok: true, message: "ae-mcp can resume the bridge after After Effects saves." };
  }
  if (/-1743|not authori[sz]ed|Not allowed to send/i.test(res.out)) {
    return { ok: false, message: "macOS denied it. Allow your terminal app in System Settings > Privacy & Security > Automation > Adobe After Effects." };
  }
  return { ok: false, message: res.out.trim().split("\n")[0] || "osascript failed" };
}
