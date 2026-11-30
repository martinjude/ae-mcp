/* 75_comments.jsx - what a comment is pinned on (comp, layers, properties, keyframes, project items),
 * finding it again later, and showing it to the user ("Go to"). Comments themselves are stored by the
 * server in .claude/comments.json; the engine only reads and selects things. */

L.layerById = function (comp, id, name) {
    var i, l;
    if (id !== undefined && id !== null) {
        for (i = 1; i <= comp.numLayers; i++) {
            l = comp.layer(i);
            if (L.safe(function () { return l.id; }, null) === id) return l;
        }
    }
    if (name) {
        for (i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name === name) return comp.layer(i);
    }
    return null;
};

L.timecodeOf = function (t, comp) {
    return L.safe(function () { return timeToCurrentFormat(t, comp.frameRate); }, L.round(t, 2) + "s");
};

L.register("comment_target", {}, function (a) {
    var p = app.project, ai = p.activeItem, out = {}, i, k, SEP = " \u203a ";
    if (ai && ai instanceof CompItem) {
        var comp = ai, sl = comp.selectedLayers, sp = comp.selectedProperties;
        out.comp = { id: comp.id, name: comp.name };
        out.time = L.round(comp.time, 4);
        out.frame = L.frameOf(comp.time, comp);
        out.timecode = L.timecodeOf(comp.time, comp);
        out.layers = [];
        for (i = 0; i < sl.length && i < 50; i++) out.layers.push({ id: L.safe(function () { return sl[i].id; }, null), index: sl[i].index, name: sl[i].name });
        out.props = [];
        var keyTimes = [], groups = [];
        for (i = 0; i < sp.length && out.props.length < 30; i++) {
            var q = sp[i], lyr = L.safe(function () { return q.propertyGroup(q.propertyDepth); }, null);
            var entry = { layerId: lyr ? L.safe(function () { return lyr.id; }, null) : null, layer: lyr ? lyr.name : null, path: L.propPath(q), name: q.name };
            if (q.propertyType !== PropertyType.PROPERTY) { entry.group = true; groups.push(entry); continue; }
            var keys = L.safe(function () { return q.selectedKeys; }, []) || [];
            if (keys.length) {
                entry.keyTimes = [];
                for (k = 0; k < keys.length && k < 40; k++) { var kt = L.round(q.keyTime(keys[k]), 4); entry.keyTimes.push(kt); keyTimes.push(kt); }
            }
            out.props.push(entry);
        }
        // Groups only matter when no value property is selected (a selected group also selects nothing below it).
        if (!out.props.length) out.props = groups;
        var label = comp.name;
        if (out.layers.length === 1) label += SEP + out.layers[0].name;
        else if (out.layers.length > 1) label += SEP + out.layers.length + " layers (" + L.namesOf(sl, 3).join(", ") + ")";
        if (out.props.length === 1) label += SEP + out.props[0].name;
        else if (out.props.length > 1) label += SEP + out.props.length + " properties";
        if (keyTimes.length) {
            keyTimes.sort(function (x, y) { return x - y; });
            out.kind = "keyframe";
            label += SEP + keyTimes.length + " key" + (keyTimes.length > 1 ? "s" : "") + " " + L.timecodeOf(keyTimes[0], comp) +
                (keyTimes.length > 1 ? "-" + L.timecodeOf(keyTimes[keyTimes.length - 1], comp) : "");
        } else {
            out.kind = out.props.length ? "property" : (out.layers.length ? "layer" : "comp");
            label += " @ " + out.timecode;
        }
        out.label = label;
        if (!out.layers.length) delete out.layers;
        if (!out.props.length) delete out.props;
        return out;
    }
    var items = L.safe(function () { return p.selection; }, []) || [];
    if (items.length) {
        out.kind = "item";
        out.items = [];
        for (i = 0; i < items.length && i < 30; i++) out.items.push({ id: items[i].id, name: items[i].name, type: L.safe(function () { return items[i].typeName; }, null) });
        out.label = items.length === 1 ? items[0].name : items.length + " items (" + L.namesOf(items, 3).join(", ") + ")";
        return out;
    }
    out.kind = "project";
    out.label = L.safe(function () { return p.file ? File.decode(p.file.name) : "Untitled Project"; }, "project");
    return out;
});

/* Where each target is now: names may have changed, layers may have moved or been deleted. */
L.register("comment_locate", {}, function (a) {
    var list = a.targets || [], out = [], i, j;
    for (i = 0; i < list.length; i++) {
        var t = list[i] || {}, r = { found: true };
        if (t.comp) {
            var comp = L.itemById(t.comp.id);
            if (!comp || !(comp instanceof CompItem)) comp = L.safe(function () { return L.findComp(t.comp.name); }, null);
            if (!comp) { r.found = false; r.missing = "composition '" + t.comp.name + "'"; out.push(r); continue; }
            r.comp = comp.name;
            r.layers = [];
            var gone = [];
            for (j = 0; t.layers && j < t.layers.length; j++) {
                var l = L.layerById(comp, t.layers[j].id, t.layers[j].name);
                if (l) r.layers.push({ index: l.index, name: l.name });
                else gone.push(t.layers[j].name);
            }
            if (gone.length) { r.missingLayers = gone; if (!r.layers.length) r.found = false; }
            if (!r.layers.length) delete r.layers;
        } else if (t.items) {
            r.items = [];
            for (j = 0; j < t.items.length; j++) {
                var it = L.itemById(t.items[j].id);
                if (it) r.items.push(it.name);
            }
            if (!r.items.length) { r.found = false; r.missing = "project item(s)"; }
        }
        out.push(r);
    }
    return { targets: out };
});

/* "Go to": open the comp, select the layers, put the playhead on the comment's time, reveal the properties
 * and select the keyframes. Only changes the selection and the time, never the project. */
L.register("comment_focus", {}, function (a) {
    var t = a.target || {}, i, j, warn = null;
    if (t.comp) {
        var comp = L.itemById(t.comp.id);
        if (!comp || !(comp instanceof CompItem)) comp = L.safe(function () { return L.findComp(t.comp.name); }, null);
        if (!comp) throw L.err("NOT_FOUND", "The composition '" + t.comp.name + "' no longer exists.");
        L.safe(function () { comp.openInViewer(); return true; }, null);
        var sel = comp.selectedLayers;
        for (i = 0; i < sel.length; i++) sel[i].selected = false;
        var layers = [];
        for (j = 0; t.layers && j < t.layers.length; j++) {
            var l = L.layerById(comp, t.layers[j].id, t.layers[j].name);
            if (l) { l.selected = true; layers.push(l); } else warn = "Some layers of this comment were deleted or renamed.";
        }
        var time = t.time;
        for (j = 0; t.props && j < t.props.length; j++) {
            var pr = t.props[j], owner = L.layerById(comp, pr.layerId, pr.layer);
            if (!owner) continue;
            owner.selected = true;
            var prop = L.safe(function () { return L.resolveProperty(owner, pr.path, true); }, null);
            if (!prop) { warn = "Property '" + pr.name + "' was not found any more."; continue; }
            L.safe(function () { prop.selected = true; return true; }, null);
            if (pr.keyTimes && prop.numKeys) {
                for (var k = 0; k < pr.keyTimes.length; k++) {
                    var idx = L.safe(function () { return prop.nearestKeyIndex(pr.keyTimes[k]); }, 0);
                    if (idx && Math.abs(prop.keyTime(idx) - pr.keyTimes[k]) < comp.frameDuration) L.safe(function () { prop.setSelectedAtKey(idx, true); return true; }, null);
                }
                if (time === undefined || time === null) time = pr.keyTimes[0];
            }
        }
        if (time !== undefined && time !== null) comp.time = Math.max(0, Math.min(time, comp.duration));
        return { comp: comp.name, layers: L.namesOf(layers, 10), time: L.round(comp.time, 3), warning: warn };
    }
    if (t.items) {
        var found = [];
        for (i = 1; i <= app.project.numItems; i++) app.project.item(i).selected = false;
        for (j = 0; j < t.items.length; j++) {
            var it = L.itemById(t.items[j].id);
            if (it) { it.selected = true; found.push(it.name); }
        }
        return { items: found, warning: found.length ? null : "These project items no longer exist." };
    }
    return { project: true };
});

L.register("project_info", {}, function () { return L.projectInfo(); });
