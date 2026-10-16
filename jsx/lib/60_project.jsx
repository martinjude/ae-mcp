/* 60_project.jsx - project items, project files, frame capture, rendering, undo, raw scripts. */

L.register("manage_project_item", { undo: true }, function (a) {
    var op = L.norm(a.operation || "");
    if (op === "createfolder") {
        if (!a.new_name && !a.name) throw L.err("BAD_VALUE", "Pass `new_name` for the folder.");
        var nf = app.project.items.addFolder(String(a.new_name || a.name));
        if (a.folder) nf.parentFolder = L.findOrCreateFolder(a.folder);
        return { created: L.itemSummary(nf) };
    }
    var item = L.findItem(a.item);
    var name = item.name;
    if (op === "rename") {
        if (!a.new_name) throw L.err("BAD_VALUE", "Pass `new_name`.");
        item.name = String(a.new_name);
    } else if (op === "delete" || op === "remove") {
        item.remove();
        return { deleted: name };
    } else if (op === "movetofolder" || op === "move") {
        item.parentFolder = (!a.folder || L.norm(a.folder) === "root") ? app.project.rootFolder : L.findOrCreateFolder(a.folder);
    } else if (op === "duplicate") {
        if (!(item instanceof CompItem)) throw L.err("BAD_VALUE", "Only compositions can be duplicated.");
        item = item.duplicate();
        if (a.new_name) item.name = String(a.new_name);
    } else if (op === "open") {
        if (!(item instanceof CompItem)) throw L.err("BAD_VALUE", "Only compositions can be opened in the viewer.");
        L.openInViewer(item);
        L.rememberComp(item);
    } else if (op === "inspect" || op === "get") {
        /* no change */
    } else {
        throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.", "Use rename, delete, move_to_folder, duplicate, open, create_folder or inspect.");
    }
    return { item: L.itemSummary(item) };
});

L.register("project_file", {}, function (a) {
    var op = L.norm(a.operation || "info"), p = app.project;
    var dirty = L.safe(function () { return p.dirty; }, false);
    var info = function () {
        return { name: p.file ? File.decode(p.file.name) : "Untitled Project", path: p.file ? p.file.fsName : null, unsavedChanges: L.safe(function () { return p.dirty; }, null) };
    };
    if (op === "info") return info();
    if (op === "save") {
        if (!p.file && !a.path) throw L.err("BAD_VALUE", "The project has never been saved; pass `path` (ending in .aep).");
        if (a.path) p.save(new File(L.expandPath(a.path))); else p.save();
        return info();
    }
    if (op === "saveas") {
        if (!a.path) throw L.err("BAD_VALUE", "Pass `path` (ending in .aep).");
        p.save(new File(L.expandPath(a.path)));
        return info();
    }
    if ((op === "open" || op === "new") && dirty && !L.toBool(a.discard_unsaved)) {
        throw L.err("UNSAVED_CHANGES", "The current project has unsaved changes.", "Save first (operation: save), or pass discard_unsaved: true to throw them away. Ask the user before discarding.");
    }
    if (op === "open") {
        if (!a.path) throw L.err("BAD_VALUE", "Pass `path` to an .aep file.");
        var f = new File(L.expandPath(a.path));
        if (!f.exists) throw L.err("FILE_NOT_FOUND", "File not found: " + f.fsName);
        p.close(CloseOptions.DO_NOT_SAVE_CHANGES);
        app.open(f);
        p = app.project;
        L.state().lastCompId = null;
        return { opened: f.fsName, project: info() };
    }
    if (op === "new") {
        p.close(CloseOptions.DO_NOT_SAVE_CHANGES);
        app.newProject();
        p = app.project;
        L.state().lastCompId = null;
        return { created: true, project: info() };
    }
    throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.", "Use info, save, save_as, open or new.");
});

L.register("capture_frame", {}, function (a) {
    var comp = L.findComp(a.comp);
    var t = L.snapTime(L.has(a, "time") ? L.toTime(a.time, comp) : comp.time, comp, true);
    if (t < 0 || t > comp.duration) throw L.err("BAD_VALUE", "time " + t + " is outside the composition (0 - " + L.round(comp.duration, 3) + "s).");
    if (!a.output_path) throw L.err("BAD_VALUE", "output_path missing (set by the server).");
    var f = new File(a.output_path);
    if (f.exists) f.remove();
    try {
        comp.saveFrameToPng(t, f);
    } catch (e) {
        throw L.err("UNSUPPORTED", "This version of After Effects can't save frames from scripts: " + L.formatError(e).message);
    }
    return { path: f.fsName, comp: comp.name, time: L.round(t, 3), width: comp.width, height: comp.height, bgColor: L.val(comp.bgColor) };
});

L.register("render_composition", {}, function (a) {
    var comp = L.findComp(a.comp), rq = app.project.renderQueue;
    var item = rq.items.add(comp), om = item.outputModule(1), notes = [];
    if (a.list_templates) {
        var res = { renderSettingsTemplates: L.safe(function () { return item.templates; }, []), outputModuleTemplates: L.safe(function () { return om.templates; }, []) };
        item.remove();
        return res;
    }
    if (a.render_settings_template) item.applyTemplate(String(a.render_settings_template));
    if (a.output_module_template) {
        try { om.applyTemplate(String(a.output_module_template)); }
        catch (e) {
            var tpl = L.safe(function () { return om.templates; }, []);
            item.remove();
            throw L.err("BAD_VALUE", "Output module template '" + a.output_module_template + "' not found.", "Available: " + tpl.join(", "));
        }
    }
    if (a.work_area_only) {
        item.timeSpanStart = comp.workAreaStart;
        item.timeSpanDuration = comp.workAreaDuration;
    }
    if (!a.output_path) { item.remove(); throw L.err("BAD_VALUE", "Pass `output_path` (absolute path; the extension may be adjusted by the template)."); }
    om.file = new File(L.expandPath(a.output_path));
    var out = { queued: true, comp: comp.name, output: om.file.fsName, outputModule: L.safe(function () { return om.name; }, null) };
    if (a.start === undefined || L.toBool(a.start)) {
        // Render only our item: temporarily un-queue others.
        var others = [];
        for (var i = 1; i <= rq.numItems; i++) {
            var it = rq.item(i);
            if (it !== item && it.status === RQItemStatus.QUEUED) { it.render = false; others.push(it); }
        }
        try { rq.render(); } finally { for (var j = 0; j < others.length; j++) L.safe(function () { others[j].render = true; }); }
        out.rendered = true;
        out.status = L.safe(function () { return item.status === RQItemStatus.DONE ? "done" : String(item.status); }, null);
        var rf = new File(om.file.fsName);
        out.exists = rf.exists;
        if (rf.exists) out.bytes = rf.length;
        if (others.length) notes.push(others.length + " other queued item(s) were skipped and left queued.");
    }
    if (notes.length) out.notes = notes;
    return out;
});

L.register("undo", {}, function (a) {
    var n = L.has(a, "steps") ? Math.max(1, Math.min(20, Math.round(L.toNumber(a.steps, "steps")))) : 1;
    for (var i = 0; i < n; i++) app.executeCommand(16); // Edit > Undo
    return { undone: n, note: "Each MCP tool call is one undo step." };
});

L.register("run_extendscript", { undo: true }, function (a) {
    var code = String(a.code || "");
    if (!code) throw L.err("BAD_VALUE", "Pass `code`.");
    var result;
    var aemcp = L; // helpers available to the snippet: aemcp.findComp(name), aemcp.findLayer(comp, ref), aemcp.resolveProperty(layer, path)
    if (/(^|[^\w$.])return\b/.test(code)) result = (new Function("aemcp", code))(aemcp);
    else result = eval(code);
    return { result: L.toPlain(result, a.depth || 3) };
});

/* Several frames in one request (contact sheet). Times are given, or `count` frames spread over the work area. */
L.register("capture_frames", {}, function (a) {
    var comp = L.findComp(a.comp), paths = a.output_paths, times = [], i;
    if (!(paths instanceof Array) || !paths.length) throw L.err("BAD_VALUE", "output_paths missing (set by the server).");
    if (a.times instanceof Array && a.times.length) {
        for (i = 0; i < a.times.length; i++) times.push(L.toTime(a.times[i], comp, "times"));
    } else {
        var n = paths.length, start = comp.workAreaStart, last = comp.workAreaStart + comp.workAreaDuration - comp.frameDuration;
        if (n === 1) times.push(start + (last - start) / 2);
        else for (i = 0; i < n; i++) times.push(start + (last - start) * i / (n - 1));
    }
    if (times.length !== paths.length) throw L.err("BAD_VALUE", "times and output_paths differ in length.");
    for (i = 0; i < times.length; i++) {
        if (times[i] < 0 || times[i] > comp.duration) throw L.err("BAD_VALUE", "time " + L.round(times[i], 3) + " is outside the composition (0 - " + L.round(comp.duration, 3) + "s).");
        times[i] = Math.round(times[i] / comp.frameDuration) * comp.frameDuration;
        var f = new File(paths[i]);
        if (f.exists) f.remove();
        try { comp.saveFrameToPng(times[i], f); }
        catch (e) { throw L.err("UNSUPPORTED", "This version of After Effects can't save frames from scripts: " + L.formatError(e).message); }
        times[i] = L.round(times[i], 3);
    }
    return { comp: comp.name, times: times, width: comp.width, height: comp.height, bgColor: L.val(comp.bgColor) };
});
