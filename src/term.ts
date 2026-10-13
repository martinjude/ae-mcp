/** Status marks: symbols in a terminal, ASCII when piped (the AE panel reads our output via system.callSystem). */
const tty = !!process.stdout.isTTY;
export const OK = tty ? "✓" : "[ok]";
export const BAD = tty ? "✗" : "[x]";
export const DOT = tty ? "•" : "-";
