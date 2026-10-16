/* 80_batch.jsx - several commands in one request and one undo group. The server validates the
 * operations against each tool's schema first; here they run in order. */

L.register("batch", { undo: true }, function (a) {
    var ops = a.operations, out = [], failed = 0, i;
    var stop = a.stop_on_error === undefined ? true : L.toBool(a.stop_on_error);
    if (!(ops instanceof Array) || !ops.length) throw L.err("BAD_VALUE", "Pass `operations`.");
    for (i = 0; i < ops.length; i++) {
        var op = ops[i], c = L.commands[op.command];
        if (!c || op.command === "batch") {
            out.push({ index: i + 1, tool: op.command, ok: false, error: { code: "UNKNOWN_COMMAND", message: "Unknown command '" + op.command + "'." } });
            failed++;
            if (stop) break;
            continue;
        }
        L.beginCommand(true);
        try {
            var entry = { index: i + 1, tool: op.command, ok: true, result: c.fn(op.args || {}) };
            L.flushSnaps();
            if (L._warnings.length) entry.warnings = L._warnings;
            out.push(entry);
        } catch (e) {
            L._snapped = [];
            out.push({ index: i + 1, tool: op.command, ok: false, error: L.formatError(e) });
            failed++;
            if (stop) break;
        }
    }
    L._warnings = [];
    if (failed) {
        L.warn(failed + " of " + ops.length + " operation(s) failed" + (stop && out.length < ops.length ? "; stopped at the first error, the rest did not run" : "") +
            ". Successful operations are applied; one `undo` reverts the whole batch.");
    }
    return { ran: out.length, total: ops.length, failed: failed, results: out };
});
