#!/usr/bin/env node
/*
 * Pseudo-terminal host for the AE MCP panel's Claude tab.
 *
 *   node dist/pty-host.js <claude|custom> [--aep F] [--cwd D] [--cols N] [--rows N] [-- agent args]
 *
 * The panel (CEP) spawns this with the user's Node (install.json nodePath), not CEP's own Node, so
 * the native pty module never has to match CEP's ABI. Protocol: JSON lines.
 *   stdin  {t:"input", d}  {t:"resize", cols, rows}  {t:"kill"}
 *   stdout {t:"ready", plan}  {t:"data", d}  {t:"exit", code, signal}  {t:"error", message, hint}
 * Uses node-pty; falls back to a small python3 pty relay when node-pty can't load.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { childEnv } from "./clients.js";
import { parseLaunchArgs, planLaunch, type Plan } from "./launch.js";

interface Term {
  write(d: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

const out = (msg: Record<string, unknown>) => {
  try { process.stdout.write(JSON.stringify(msg) + "\n"); } catch { /* panel gone */ }
};

/* Coalesce output: a busy TUI writes thousands of tiny chunks. */
let pending = "";
let timer: NodeJS.Timeout | null = null;
function emit(d: string) {
  pending += d;
  if (pending.length > 64 * 1024) flush();
  else if (!timer) timer = setTimeout(flush, 8);
}
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (pending) { out({ t: "data", d: pending }); pending = ""; }
}

function argOf(argv: string[], name: string, dflt: number) {
  const i = argv.indexOf(name);
  const n = i >= 0 ? parseInt(argv[i + 1], 10) : NaN;
  return isFinite(n) && n > 4 ? n : dflt;
}

function command(plan: Plan): { file: string; args: string[] } {
  if (plan.shell) return { file: "/bin/sh", args: ["-c", plan.shell] };
  return { file: plan.binPath!, args: plan.args };
}

function env(plan: Plan): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...childEnv(), ...plan.env, TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "ae-mcp" };
  // Apps launched from the Dock often have no locale: without one, TUIs draw boxes as "?".
  if (!e.LANG && !e.LC_ALL) e.LANG = "en_US.UTF-8";
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}

function withNodePty(plan: Plan, cols: number, rows: number, onExit: (code: number | null, signal?: number | null) => void): Term {
  const require = createRequire(import.meta.url);
  const pty = require("node-pty");
  const { file, args } = command(plan);
  const p = pty.spawn(file, args, { name: "xterm-256color", cols, rows, cwd: plan.cwd, env: env(plan) });
  p.onData(emit);
  p.onExit((e: { exitCode: number; signal?: number }) => onExit(e.exitCode, e.signal ?? null));
  return { write: (d) => p.write(d), resize: (c, r) => p.resize(c, r), kill: () => p.kill() };
}

const PY_RELAY = String.raw`
import os, pty, sys, select, struct, fcntl, termios
cols, rows = int(sys.argv[1]), int(sys.argv[2])
argv = sys.argv[3:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
def setsize(c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
setsize(cols, rows)
fds = [fd, 0, 3]
ctl = b''
while True:
    try:
        r, _, _ = select.select(fds, [], [])
    except InterruptedError:
        continue
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b''
        if not data:
            break
        os.write(1, data)
    if 0 in r:
        data = os.read(0, 65536)
        if data:
            os.write(fd, data)
        else:
            fds.remove(0)
    if 3 in r:
        data = os.read(3, 1024)
        if not data:
            fds.remove(3)
        ctl += data
        while b'\n' in ctl:
            line, ctl = ctl.split(b'\n', 1)
            parts = line.split()
            if len(parts) == 2:
                setsize(int(parts[0]), int(parts[1]))
_, status = os.waitpid(pid, 0)
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1)
`;

function withPython(plan: Plan, cols: number, rows: number, onExit: (code: number | null) => void): Term {
  const py = ["/usr/bin/python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3"].find((p) => existsSync(p));
  if (!py) throw new Error("No pseudo-terminal available: node-pty failed to load and python3 was not found.");
  const { file, args } = command(plan);
  const child = spawn(py, ["-c", PY_RELAY, String(cols), String(rows), file, ...args], { cwd: plan.cwd, env: env(plan), stdio: ["pipe", "pipe", "pipe", "pipe"] });
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", emit);
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", emit);
  child.on("exit", (code) => onExit(code));
  const ctl = child.stdio[3] as NodeJS.WritableStream;
  return {
    write: (d) => child.stdin!.write(d),
    resize: (c, r) => ctl.write(`${c} ${r}\n`),
    kill: () => child.kill("SIGHUP"),
  };
}

function main() {
  const argv = process.argv.slice(2);
  const cols = argOf(argv, "--cols", 100);
  const rows = argOf(argv, "--rows", 30);
  let plan: Plan;
  try {
    const o = parseLaunchArgs(argv);
    plan = planLaunch(o).plan;
  } catch (e: any) {
    out({ t: "error", message: e?.message ?? String(e) });
    process.exit(1);
  }
  if (!plan.shell && !plan.binPath) {
    out({ t: "error", message: `${plan.label} (\`${plan.bin}\`) was not found on this Mac.`, hint: `Install it: ${plan.installHint}` });
    process.exit(1);
  }
  let term: Term;
  let backend = "node-pty";
  const onExit = (code: number | null, signal?: number | null) => {
    flush();
    out({ t: "exit", code, signal: signal ?? null });
    setTimeout(() => process.exit(0), 50);
  };
  try {
    if (process.env.AEMCP_PTY === "python") throw new Error("python relay forced (AEMCP_PTY=python)");
    term = withNodePty(plan, cols, rows, onExit);
  } catch (e: any) {
    backend = "python";
    try { term = withPython(plan, cols, rows, onExit); } catch (e2: any) { out({ t: "error", message: e2?.message ?? String(e2), hint: `node-pty: ${e?.message ?? e}` }); process.exit(1); }
  }
  out({ t: "ready", backend, plan: { client: plan.client, label: plan.label, cwd: plan.cwd, mode: plan.mode, notes: plan.notes } });

  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.t === "input" && typeof m.d === "string") term.write(m.d);
      else if (m.t === "resize" && m.cols > 4 && m.rows > 2) { try { term.resize(Math.floor(m.cols), Math.floor(m.rows)); } catch { /* exited */ } }
      else if (m.t === "kill") term.kill();
    }
  });
  // The panel closed (After Effects quit or the panel reloaded): end the session.
  process.stdin.on("end", () => { try { term.kill(); } catch { /* gone */ } setTimeout(() => process.exit(0), 500); });
}

main();
