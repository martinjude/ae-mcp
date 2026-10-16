/* 70_context.jsx - project snapshot for the per-project .claude/CLAUDE.md (comps, fonts, colors,
 * footage, render queue). Bounded so it stays fast on big projects. */

L.hex = function (c) {
    var s = "#";
    for (var i = 0; i < 3; i++) s += ("0" + Math.round(Math.max(0, Math.min(1, c[i])) * 255).toString(16)).slice(-2);
    return s.toUpperCase();
};

L.RQ_STATUS_KEYS = ["QUEUED", "USER_STOPPED", "ERR_STOPPED", "DONE", "RENDERING", "UNQUEUED", "NEEDS_OUTPUT", "WILL_CONTINUE"];

L.topKeys = function (counts, max) {
    var arr = [];
    for (var k in counts) if (counts.hasOwnProperty(k)) arr.push({ k: k, n: counts[k] });
    arr.sort(function (x, y) { return y.n - x.n; });
    var out = [];
    for (var i = 0; i < arr.length && i < max; i++) out.push(arr[i].k);
    return out;
};

L.register("project_snapshot", {}, function (a) {
    var p = app.project, t0 = new Date().getTime(), budget = a.budget_ms || 1500, maxLayers = 2000;
    var items = L.allItems(), comps = [], usedIn = {}, fonts = {}, colors = {}, kinds = {}, missing = [], footage = 0, scanned = 0, truncated = false, i, j;
    var addColor = function (c) { if (c && c.length >= 3) { var h = L.hex(c); colors[h] = (colors[h] || 0) + 1; } };
    for (i = 0; i < items.length; i++) {
        var it = items[i], kind = L.itemKind(it);
        if (kind === "composition") { comps.push(it); continue; }
        if (kind === "folder") continue;
        footage++;
        kinds[kind] = (kinds[kind] || 0) + 1;
        if (kind === "solid") addColor(L.safe(function () { return it.mainSource.color; }, null));
        if (L.safe(function () { return it.footageMissing; }, false) && missing.length < 20) {
            missing.push({ name: it.name, path: L.safe(function () { return it.mainSource.missingFootagePath; }, null) || L.safe(function () { return it.file.fsName; }, null) });
        }
    }
    var scanShape = function (g, depth, budgetLeft) {
        for (var s = 1; s <= g.numProperties && budgetLeft.n > 0; s++) {
            var q = g.property(s);
            budgetLeft.n--;
            if (q.matchName === "ADBE Vector Fill Color" || q.matchName === "ADBE Vector Stroke Color") addColor(L.safe(function () { return q.value; }, null));
            else if (q.propertyType !== PropertyType.PROPERTY && depth < 6) scanShape(q, depth + 1, budgetLeft);
        }
    };
    for (i = 0; i < comps.length && !truncated; i++) {
        for (j = 1; j <= comps[i].numLayers; j++) {
            if (++scanned > maxLayers || new Date().getTime() - t0 > budget) { truncated = true; break; }
            var lyr = comps[i].layer(j), src = L.safe(function () { return lyr.source; }, null);
            if (src && src instanceof CompItem) usedIn[src.id] = (usedIn[src.id] || 0) + 1;
            if (lyr instanceof TextLayer) {
                var td = L.safe(function () { return lyr.property("ADBE Text Properties").property("ADBE Text Document").value; }, null);
                if (td) {
                    var fnt = L.safe(function () { return td.font; }, null);
                    if (fnt) fonts[fnt] = (fonts[fnt] || 0) + 1;
                    if (L.safe(function () { return td.applyFill; }, false)) addColor(L.safe(function () { return td.fillColor; }, null));
                }
            } else if (lyr instanceof ShapeLayer) {
                scanShape(lyr.property("ADBE Root Vectors Group"), 0, { n: 200 });
            }
        }
    }
    var list = [];
    for (i = 0; i < comps.length; i++) {
        var c = comps[i];
        var o = { ref: c, name: c.name, width: c.width, height: c.height, frameRate: L.round(c.frameRate, 3), duration: L.round(c.duration, 2), numLayers: c.numLayers, usedIn: usedIn[c.id] || 0 };
        if (c.parentFolder && c.parentFolder !== p.rootFolder) o.folder = c.parentFolder.name;
        list.push(o);
    }
    // Top-level comps (not used as precomps) first, then the rest; stable within each group.
    var top = [], rest = [];
    for (i = 0; i < list.length; i++) (list[i].usedIn ? rest : top).push(list[i]);
    list = top.concat(rest).slice(0, a.max_comps || 25);
    // Timing landmarks for the main comps: composition markers (often beats or sections) and audio layers.
    for (i = 0; i < list.length && i < top.length; i++) {
        var mc = list[i].ref, mp = L.safe(function () { return mc.markerProperty; }, null), mk = [];
        for (j = 1; mp && j <= mp.numKeys && mk.length < 12; j++) mk.push({ time: L.round(mp.keyTime(j), 2), comment: L.safe(function () { return mp.keyValue(j).comment; }, "") });
        if (mk.length) list[i].markers = mk;
        var au = [];
        for (j = 1; j <= mc.numLayers && au.length < 3; j++) {
            var al = mc.layer(j), as = L.safe(function () { return al.source; }, null);
            if (as && as instanceof FootageItem && as.hasAudio && !as.hasVideo) au.push(al.name);
        }
        if (au.length) list[i].audio = au;
    }
    for (i = 0; i < list.length; i++) delete list[i].ref;
    var rq = [], q = p.renderQueue;
    for (i = 1; i <= q.numItems && rq.length < 10; i++) {
        var ri = q.item(i), st = L.safe(function () { return ri.status; }, null), name = String(st);
        for (j = 0; j < L.RQ_STATUS_KEYS.length; j++) if (RQItemStatus[L.RQ_STATUS_KEYS[j]] === st) name = L.RQ_STATUS_KEYS[j].toLowerCase();
        rq.push({ comp: L.safe(function () { return ri.comp.name; }, "?"), status: name, output: L.safe(function () { return ri.outputModule(1).file.fsName; }, null) });
    }
    return {
        aeVersion: app.version,
        language: L.safe(function () { return app.isoLanguage; }, null),
        project: {
            name: p.file ? File.decode(p.file.name) : "Untitled Project",
            path: p.file ? p.file.fsName : null,
            bitsPerChannel: p.bitsPerChannel,
            expressionEngine: L.safe(function () { return p.expressionEngine; }, null),
            numItems: p.numItems
        },
        comps: list,
        numComps: comps.length,
        fonts: L.topKeys(fonts, 20),
        colors: L.topKeys(colors, 12),
        footage: { total: footage, kinds: kinds },
        missing: missing,
        renderQueue: rq,
        motionReferences: L.safe(function () { return L.motionRefs(3, 20); }, []),
        truncated: truncated || undefined
    };
});
