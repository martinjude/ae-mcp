/* 10_resolve.jsx - finding comps, layers, items, properties, effects and fonts from loose
 * references, and converting loose values into what a given AE property expects.
 * Never rely on display names alone: After Effects may be localized. Match names are stable. */

/* ---------------------------------------------------------------- project items */

L.allItems = function () {
    var out = [], p = app.project;
    for (var i = 1; i <= p.numItems; i++) out.push(p.item(i));
    return out;
};

L.allComps = function () {
    var out = [], items = L.allItems();
    for (var i = 0; i < items.length; i++) if (items[i] instanceof CompItem) out.push(items[i]);
    return out;
};

L.itemById = function (id) {
    id = Number(id);
    var it = L.safe(function () { return app.project.itemByID(id); }, null);
    if (it) return it;
    var items = L.allItems();
    for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i];
    return null;
};

L.namesOf = function (arr, max) {
    var out = [];
    for (var i = 0; i < arr.length && i < (max || 40); i++) out.push(arr[i].name);
    return out;
};

/* Generic lookup in a list of named things: exact name, id, case/space-insensitive name. */
L.matchByRef = function (list, ref) {
    var s = L.trim(String(ref)), i, m;
    if ((m = s.match(/^id\s*[:=#]\s*(\d+)$/i))) {
        for (i = 0; i < list.length; i++) if (String(L.safe(function () { return list[i].id; })) === m[1]) return list[i];
        return null;
    }
    for (i = 0; i < list.length; i++) if (list[i].name === s) return list[i];
    var ns = L.norm(s);
    for (i = 0; i < list.length; i++) if (L.norm(list[i].name) === ns) return list[i];
    return null;
};

L.findItem = function (ref, kind) {
    if (ref === undefined || ref === null || ref === "") throw L.err("ITEM_REQUIRED", "A project item reference is required.");
    var items = L.allItems(), pool = [], i;
    for (i = 0; i < items.length; i++) if (!kind || L.itemKind(items[i]) === kind) pool.push(items[i]);
    if (typeof ref === "number") {
        var byId = L.itemById(ref);
        if (byId && (!kind || L.itemKind(byId) === kind)) return byId;
    }
    var hit = L.matchByRef(pool, ref);
    if (!hit && /^\d+$/.test(String(ref))) hit = L.itemById(Number(ref));
    if (hit) return hit;
    var label = kind || "project item";
    throw L.err("ITEM_NOT_FOUND", "No " + label + " named '" + ref + "'.",
        "Did you mean: " + (L.suggest(String(ref), L.namesOf(pool, 500)).join(", ") || "(no close match)") + ". Call get_project to list items.",
        { available: L.namesOf(pool, 40) });
};

L.findOrCreateFolder = function (name) {
    var items = L.allItems();
    for (var i = 0; i < items.length; i++) if (items[i] instanceof FolderItem && items[i].name === name) return items[i];
    return app.project.items.addFolder(name);
};

L.rememberComp = function (comp) {
    var st = L.state();
    st.lastCompId = comp.id;
    st.lastCompName = comp.name;
};

/* While a session is mid-task (last command under 90 s ago), a composition the user activated in
 * After Effects in the meantime does not hijack commands that omit `comp`: they keep going to the
 * composition the model was working in, with a warning naming both. */
L.STICKY_MS = 90000;
L.stickyComp = function (ai) {
    var st = L.state();
    if (!st.lastCompId || ai.id === st.lastCompId) return null;
    if (st.activeAfter === ai.id && st.ignoredActive !== ai.id) return null; // active since our last command: not a switch
    if (!st.lastAt || new Date().getTime() - st.lastAt > L.STICKY_MS) return null;
    var prev = L.itemById(st.lastCompId);
    if (!prev || !(prev instanceof CompItem)) return null;
    if (st.ignoredActive !== ai.id && !L._compSwitchWarned) {
        L._compSwitchWarned = true;
        L.warn("The user switched After Effects to composition '" + ai.name + "' while you were working, so this used '" + prev.name +
            "' (the composition you were working in). Pass comp: '" + ai.name + "' to work in the active one.");
    }
    st.ignoredActive = ai.id;
    return prev;
};

/* Resolve a composition. Omitted -> active comp (unless the user switched mid-task, see above)
 * -> last comp used through MCP -> the only comp. */
L.findComp = function (ref) {
    var comps = L.allComps(), c;
    if (ref === undefined || ref === null || L.trim(String(ref)) === "") {
        var ai = app.project.activeItem;
        if (ai && ai instanceof CompItem) {
            var sticky = L.stickyComp(ai);
            if (sticky) return sticky;
            L.state().ignoredActive = null;
            L.rememberComp(ai);
            return ai;
        }
        var last = L.state().lastCompId;
        if (last) {
            c = L.itemById(last);
            if (c && c instanceof CompItem) return c;
        }
        if (comps.length === 1) { L.rememberComp(comps[0]); return comps[0]; }
        if (comps.length === 0) throw L.err("NO_COMPOSITION", "The project has no compositions.", "Create one with create_composition.");
        throw L.err("COMP_REQUIRED", "No composition is active, so pass `comp`.", "Available compositions: " + L.namesOf(comps, 30).join(", "));
    }
    if (typeof ref === "number") {
        c = L.itemById(ref);
        if (c && c instanceof CompItem) { L.rememberComp(c); return c; }
    }
    c = L.matchByRef(comps, ref);
    if (!c && /^\d+$/.test(String(ref))) {
        var byId = L.itemById(Number(ref));
        if (byId instanceof CompItem) c = byId;
    }
    if (c) { L.rememberComp(c); return c; }
    var names = L.namesOf(comps, 500);
    throw L.err("COMP_NOT_FOUND", "No composition named '" + ref + "'.",
        (L.suggest(String(ref), names).length ? "Did you mean: " + L.suggest(String(ref), names).join(", ") + "? " : "") + "Available: " + L.namesOf(comps, 30).join(", "));
};

/* ---------------------------------------------------------------- layers */

L.layerList = function (comp) {
    var out = [];
    for (var i = 1; i <= comp.numLayers; i++) out.push(comp.layer(i));
    return out;
};

L.layerChoices = function (comp) {
    var out = [];
    for (var i = 1; i <= comp.numLayers && i <= 40; i++) out.push(i + ": " + comp.layer(i).name);
    return out;
};

/* Layer by 1-based index, name, 'id:<n>'. Omitted -> the single selected layer. */
L.findLayer = function (comp, ref) {
    var n = comp.numLayers;
    if (ref === undefined || ref === null || L.trim(String(ref)) === "") {
        var sel = comp.selectedLayers;
        if (sel.length === 1) return sel[0];
        throw L.err("LAYER_REQUIRED", "Pass `layer` (name or index)" + (sel.length > 1 ? "; " + sel.length + " layers are selected." : "."),
            "Layers in '" + comp.name + "': " + L.layerChoices(comp).join(" | "));
    }
    if (typeof ref === "number") {
        if (ref >= 1 && ref <= n && Math.floor(ref) === ref) return comp.layer(ref);
        throw L.err("LAYER_NOT_FOUND", "Layer index " + ref + " is out of range; '" + comp.name + "' has " + n + " layers (indices start at 1).",
            "Layers: " + L.layerChoices(comp).join(" | "));
    }
    var list = L.layerList(comp);
    var m = String(ref).match(/^id\s*[:=#]\s*(\d+)$/i);
    if (m) {
        var lyr = L.safe(function () { return app.project.layerByID(Number(m[1])); }, null);
        if (lyr && lyr.containingComp && lyr.containingComp.id === comp.id) return lyr;
    }
    var hit = L.matchByRef(list, ref);
    if (hit) return hit;
    if (/^\s*#?\d+\s*$/.test(String(ref))) {
        var idx = parseInt(String(ref).replace(/[#\s]/g, ""), 10);
        if (idx >= 1 && idx <= n) return comp.layer(idx);
    }
    var names = L.namesOf(list, 500);
    var sug = L.suggest(String(ref), names);
    throw L.err("LAYER_NOT_FOUND", "No layer '" + ref + "' in composition '" + comp.name + "'.",
        (sug.length ? "Did you mean: " + sug.join(", ") + "? " : "") + "Layers: " + L.layerChoices(comp).join(" | "));
};

/* One ref or an array of refs -> array of Layer objects (resolved up front, so indices stay valid). */
L.findLayers = function (comp, refs) {
    if (refs === undefined || refs === null) {
        var sel = comp.selectedLayers, out0 = [];
        for (var s = 0; s < sel.length; s++) out0.push(sel[s]);
        if (out0.length) return out0;
        throw L.err("LAYER_REQUIRED", "Pass `layers` (names or indices).", "Layers: " + L.layerChoices(comp).join(" | "));
    }
    if (!(refs instanceof Array)) refs = [refs];
    var out = [];
    for (var i = 0; i < refs.length; i++) out.push(L.findLayer(comp, refs[i]));
    return out;
};

/* ---------------------------------------------------------------- properties */

/* English, localization-proof aliases -> match names. Keys are normalized (lowercase, no spaces). */
L.PROP_ALIASES = {
    transform: "ADBE Transform Group",
    anchorpoint: "ADBE Anchor Point", anchor: "ADBE Anchor Point", pointofinterest: "ADBE Anchor Point",
    position: "ADBE Position", xposition: "ADBE Position_0", yposition: "ADBE Position_1", zposition: "ADBE Position_2",
    scale: "ADBE Scale", orientation: "ADBE Orientation",
    rotation: "ADBE Rotate Z", zrotation: "ADBE Rotate Z", xrotation: "ADBE Rotate X", yrotation: "ADBE Rotate Y",
    opacity: "ADBE Opacity",
    effects: "ADBE Effect Parade", effect: "ADBE Effect Parade",
    masks: "ADBE Mask Parade", maskpath: "ADBE Mask Shape", maskshape: "ADBE Mask Shape",
    maskfeather: "ADBE Mask Feather", maskopacity: "ADBE Mask Opacity", maskexpansion: "ADBE Mask Offset",
    text: "ADBE Text Properties", sourcetext: "ADBE Text Document", animators: "ADBE Text Animators",
    contents: "ADBE Root Vectors Group",
    marker: "ADBE Marker", markers: "ADBE Marker",
    timeremap: "ADBE Time Remapping", timeremapping: "ADBE Time Remapping",
    audio: "ADBE Audio Group", audiolevels: "ADBE Audio Levels",
    cameraoptions: "ADBE Camera Options Group", zoom: "ADBE Camera Zoom", depthoffield: "ADBE Camera Depth of Field",
    focusdistance: "ADBE Camera Focus Distance", aperture: "ADBE Camera Aperture", blurlevel: "ADBE Camera Blur Level",
    lightoptions: "ADBE Light Options Group", intensity: "ADBE Light Intensity", lightcolor: "ADBE Light Color",
    coneangle: "ADBE Light Cone Angle", conefeather: "ADBE Light Cone Feather 2", castsshadows: "ADBE Light Casts Shadows",
    shadowdarkness: "ADBE Light Shadow Darkness", shadowdiffusion: "ADBE Light Shadow Diffusion",
    materialoptions: "ADBE Material Options Group",
    fillcolor: "ADBE Vector Fill Color", fillopacity: "ADBE Vector Fill Opacity",
    strokecolor: "ADBE Vector Stroke Color", strokewidth: "ADBE Vector Stroke Width", strokeopacity: "ADBE Vector Stroke Opacity",
    roundness: "ADBE Vector Rect Roundness", rectsize: "ADBE Vector Rect Size", ellipsesize: "ADBE Vector Ellipse Size",
    trimstart: "ADBE Vector Trim Start", trimend: "ADBE Vector Trim End", trimoffset: "ADBE Vector Trim Offset",
    path: "ADBE Vector Shape"
};

/* Groups searched when a single-segment path isn't found at the layer's top level. */
L.LAYER_SUBGROUPS = ["ADBE Transform Group", "ADBE Text Properties", "ADBE Camera Options Group", "ADBE Light Options Group", "ADBE Audio Group", "ADBE Material Options Group"];

L.segMatches = function (p, seg, ns) {
    if (p.matchName === seg || p.name === seg) return true;
    if (L.norm(p.name) === ns) return true;
    var a = L.PROP_ALIASES[ns] || L.EFFECT_ALIASES[ns];
    return !!a && p.matchName === a;
};

L.findChild = function (group, seg) {
    var n = group.numProperties, i, p, s = L.trim(String(seg)), m = s.match(/^#(\d+)$/);
    if (m) {
        i = parseInt(m[1], 10);
        return (i >= 1 && i <= n) ? group.property(i) : null;
    }
    var ns = L.norm(s);
    // exact match name / name first, then normalized / alias
    for (i = 1; i <= n; i++) { p = group.property(i); if (p.matchName === s || p.name === s) return p; }
    for (i = 1; i <= n; i++) { p = group.property(i); if (L.segMatches(p, s, ns)) return p; }
    return null;
};

L.splitPath = function (str) {
    var parts = String(str).split(/\s*[\/>|]\s*/), out = [];
    for (var i = 0; i < parts.length; i++) if (L.trim(parts[i]) !== "") out.push(L.trim(parts[i]));
    return out;
};

L.walk = function (layer, segs) {
    var cur = layer, next, i, j, g;
    L._lastResolved = layer;
    for (i = 0; i < segs.length; i++) {
        next = L.findChild(cur, segs[i]);
        if (!next && i === 0) {
            for (j = 0; j < L.LAYER_SUBGROUPS.length && !next; j++) {
                g = L.safe(function () { return layer.property(L.LAYER_SUBGROUPS[j]); }, null);
                if (g) next = L.findChild(g, segs[0]);
            }
        }
        if (!next) return null;
        cur = next;
        L._lastResolved = cur;
    }
    return cur;
};

/* Depth-first search for properties matching a single segment anywhere under `root`. */
L.deepFind = function (root, seg, wantGroup) {
    var found = [], visited = 0, s = L.trim(String(seg)), ns = L.norm(s);
    function visit(g) {
        for (var i = 1; i <= g.numProperties; i++) {
            if (++visited > 4000 || found.length > 20) return;
            var p = g.property(i);
            var isProp = p.propertyType === PropertyType.PROPERTY;
            if ((isProp || wantGroup) && L.segMatches(p, s, ns)) found.push(p);
            if (!isProp) visit(p);
        }
    }
    visit(root);
    return found;
};

L.childSummary = function (group, max) {
    var out = [];
    for (var i = 1; i <= group.numProperties && out.length < (max || 40); i++) {
        var p = group.property(i);
        out.push(p.name + (p.name !== p.matchName ? " (" + p.matchName + ")" : ""));
    }
    return out;
};

/* Path string that resolves back to `p`: per segment the match name if unique among siblings,
 * else the display name if unique, else "#index". */
L.segFor = function (parent, child) {
    var mn = 0, nm = 0;
    for (var i = 1; i <= parent.numProperties; i++) {
        var s = parent.property(i);
        if (s.matchName === child.matchName) mn++;
        if (s.name === child.name) nm++;
    }
    if (mn === 1) return child.matchName;
    if (nm === 1 && !/[\/>|]/.test(child.name) && !/^#\d+$/.test(child.name)) return child.name;
    return "#" + child.propertyIndex;
};

L.propPath = function (p) {
    var segs = [], cur = p, guard = 0;
    while (cur && cur.propertyDepth > 0 && guard++ < 50) {
        var parent = cur.parentProperty;
        segs.unshift(L.segFor(parent, cur));
        cur = parent;
    }
    return segs.join("/");
};

L.resolveProperty = function (layer, path, wantGroup) {
    if (path === undefined || path === null || L.trim(String(path)) === "") {
        throw L.err("PROPERTY_REQUIRED", "Pass `property`, e.g. 'Position', 'Transform/Opacity' or an effect parameter path.");
    }
    var str = L.trim(String(path)), segs = L.splitPath(str), p = L.walk(layer, segs);
    if (!p && segs.length === 1 && str.indexOf(".") > 0) p = L.walk(layer, str.split("."));
    var deepest = L._lastResolved;
    if (!p) {
        var last = segs[segs.length - 1];
        var root = (deepest && deepest !== layer) ? deepest : layer;
        var found = L.deepFind(root, last, wantGroup);
        if (!found.length && root !== layer) found = L.deepFind(layer, last, wantGroup);
        if (found.length === 1) p = found[0];
        else if (found.length > 1) {
            var paths = [];
            for (var i = 0; i < found.length && i < 15; i++) paths.push(L.propPath(found[i]) + "  [" + found[i].name + "]");
            throw L.err("AMBIGUOUS_PROPERTY", "'" + str + "' matches " + found.length + " properties on layer '" + layer.name + "'.", "Use one of these exact paths: " + paths.join(" ; "));
        }
    }
    if (!p) {
        var where = (deepest && deepest !== layer) ? "group '" + deepest.name + "'" : "layer '" + layer.name + "'";
        throw L.err("PROPERTY_NOT_FOUND", "Property '" + str + "' not found on layer '" + layer.name + "'.",
            "Children of " + where + ": " + L.childSummary(deepest || layer).join(", ") + ". Use get_properties to explore paths.");
    }
    if (!wantGroup && p.propertyType !== PropertyType.PROPERTY) {
        throw L.err("NOT_A_PROPERTY", "'" + str + "' is a group, not a value property.", "Its children: " + L.childSummary(p).join(", "));
    }
    return p;
};

L.propInfo = function (p, withValue) {
    var o = { path: L.propPath(p), name: p.name, matchName: p.matchName };
    if (p.propertyType === PropertyType.PROPERTY) {
        o.valueType = L.valueTypeName(p);
        if (withValue && p.propertyValueType !== PropertyValueType.NO_VALUE && p.propertyValueType !== PropertyValueType.CUSTOM_VALUE) {
            var v = L.safe(function () { return p.value; }, undefined);
            if (v !== undefined) o.value = L.val(v);
        }
        if (p.numKeys > 0) o.numKeys = p.numKeys;
        if (L.safe(function () { return p.canSetExpression && p.expression !== ""; })) {
            o.expression = p.expression;
            if (!p.expressionEnabled) o.expressionEnabled = false;
            if (p.expressionError) o.expressionError = p.expressionError;
        }
        if (L.safe(function () { return p.hasMin; })) o.min = L.round(p.minValue);
        if (L.safe(function () { return p.hasMax; })) o.max = L.round(p.maxValue);
        if (L.safe(function () { return p.isDropdownEffect; })) o.options = L.safe(function () { return p.propertyParameters; });
        if (L.safe(function () { return p.dimensionsSeparated; })) o.dimensionsSeparated = true;
    } else {
        o.group = true;
        o.numChildren = p.numProperties;
    }
    if (L.safe(function () { return !p.enabled; })) o.enabled = false;
    return o;
};

/* ---------------------------------------------------------------- values */

L.toShape = function (v) {
    if (v instanceof Shape) return v;
    if (!v || typeof v !== "object") throw L.err("BAD_VALUE", "Shape values need {vertices: [[x,y],...], closed: true}.");
    var verts = v.vertices || v.points;
    if (!(verts instanceof Array) || verts.length < 2) throw L.err("BAD_VALUE", "Shape needs at least 2 vertices: {vertices: [[x,y],...]}.");
    var s = new Shape(), vv = [], i;
    for (i = 0; i < verts.length; i++) vv.push(L.toVector(verts[i], "vertex", 2, 2));
    s.vertices = vv;
    if (v.inTangents) { var it = []; for (i = 0; i < v.inTangents.length; i++) it.push(L.toVector(v.inTangents[i], "inTangent", 2, 2)); s.inTangents = it; }
    if (v.outTangents) { var ot = []; for (i = 0; i < v.outTangents.length; i++) ot.push(L.toVector(v.outTangents[i], "outTangent", 2, 2)); s.outTangents = ot; }
    s.closed = v.closed === undefined ? true : L.toBool(v.closed);
    return s;
};

/* Convert a loose JSON value into what property `p` accepts. */
L.coerceValue = function (p, v, comp) {
    var T = PropertyValueType, t = p.propertyValueType, label = "'" + p.name + "'";
    var cur = L.safe(function () { return p.value; }, null);
    var a, i;
    if (t === T.OneD) {
        if (typeof v === "string" && L.safe(function () { return p.isDropdownEffect; })) {
            var opts = p.propertyParameters || [];
            for (i = 0; i < opts.length; i++) if (L.norm(opts[i]) === L.norm(v)) return i + 1;
        }
        return L.toNumber(v, label);
    }
    if (t === T.TwoD || t === T.TwoD_SPATIAL || t === T.ThreeD || t === T.ThreeD_SPATIAL) {
        var spatial = (t === T.TwoD_SPATIAL || t === T.ThreeD_SPATIAL);
        var dims = (t === T.TwoD || t === T.TwoD_SPATIAL) ? 2 : 3;
        if (typeof v === "number" || (typeof v === "string" && !isNaN(Number(v)))) {
            if (spatial) throw L.err("BAD_VALUE", label + " needs " + dims + " numbers like [x, y], got a single number.");
            a = [];
            for (i = 0; i < dims; i++) a.push(L.toNumber(v, label));
            return a;
        }
        a = L.toArray(v, label);
        if (a.length > dims) a = a.slice(0, dims);
        while (a.length < dims && cur instanceof Array && cur.length > a.length) a.push(cur[a.length]);
        if (a.length < 2) throw L.err("BAD_VALUE", label + " needs " + dims + " numbers.");
        return a;
    }
    if (t === T.COLOR) {
        var c = L.toColor(v, label);
        c.push(1);
        return c;
    }
    if (t === T.SHAPE) return L.toShape(v);
    if (t === T.TEXT_DOCUMENT) {
        var td = cur;
        if (typeof v === "string" || typeof v === "number") { td.text = String(v).replace(/\r\n|\n/g, "\r"); return td; }
        if (v && typeof v === "object") { L.applyTextDocOptions(td, v); return td; }
        throw L.err("BAD_VALUE", "Source Text needs a string (or use update_text for styling).");
    }
    if (t === T.LAYER_INDEX) {
        if (v === 0 || v === null || v === "" || v === "none") return 0;
        return L.findLayer(comp, v).index;
    }
    if (t === T.MASK_INDEX) return L.toNumber(v, label);
    if (t === T.MARKER) {
        if (typeof v === "string") return new MarkerValue(v);
        var mv = new MarkerValue(v && v.comment ? String(v.comment) : "");
        if (v && L.has(v, "duration")) mv.duration = L.toNumber(v.duration, "duration");
        return mv;
    }
    throw L.err("READ_ONLY", label + " has no settable value (" + L.valueTypeName(p) + ").");
};

/* Set a static value (time omitted) or a keyframe (time given). */
L.setPropValue = function (p, v, comp, time) {
    if (L.safe(function () { return p.dimensionsSeparated; })) {
        throw L.err("DIMENSIONS_SEPARATED", "'" + p.name + "' has separated dimensions.", "Set 'X Position' / 'Y Position' (and 'Z Position') individually.");
    }
    var val = L.coerceValue(p, v, comp);
    if (time !== undefined && time !== null) {
        p.setValueAtTime(L.snapTime(L.toTime(time, comp), comp), val);
        return;
    }
    if (p.numKeys > 0) {
        throw L.err("HAS_KEYFRAMES", "'" + p.name + "' has " + p.numKeys + " keyframe(s), so a static value can't be set.",
            "Pass `time` to add/replace a keyframe, or call remove_keyframes first.");
    }
    p.setValue(val);
};

/* ---------------------------------------------------------------- effects */

/* English effect names -> match names, so effects work in localized After Effects. */
L.EFFECT_ALIASES = {
    gaussianblur: "ADBE Gaussian Blur 2", blur: "ADBE Gaussian Blur 2", fastboxblur: "ADBE Box Blur2", boxblur: "ADBE Box Blur2",
    directionalblur: "ADBE Motion Blur", radialblur: "ADBE Radial Blur", channelblur: "ADBE Channel Blur",
    camerablur: "ADBE Camera Lens Blur", cameralensblur: "ADBE Camera Lens Blur",
    ccradialfastblur: "CC Radial Fast Blur", sharpen: "ADBE Sharpen", unsharpmask: "ADBE Unsharp Mask",
    glow: "ADBE Glo2", dropshadow: "ADBE Drop Shadow", radialshadow: "ADBE Radial Shadow", bevelalpha: "ADBE Bevel Alpha",
    fill: "ADBE Fill", tint: "ADBE Tint", tritone: "ADBE Tritone", invert: "ADBE Invert",
    curves: "ADBE CurvesCustom", levels: "ADBE Easy Levels2", huesaturation: "ADBE HUE SATURATION",
    brightnesscontrast: "ADBE Brightness & Contrast 2", brightnessandcontrast: "ADBE Brightness & Contrast 2",
    exposure: "ADBE Exposure2", vibrance: "ADBE Vibrance", blackwhite: "ADBE Black&White", blackandwhite: "ADBE Black&White",
    lumetricolor: "ADBE Lumetri", lumetri: "ADBE Lumetri", changetocolor: "ADBE Change To Color", changecolor: "ADBE Change Color",
    gradientramp: "ADBE Ramp", ramp: "ADBE Ramp", gradient: "ADBE Ramp", fourcolorgradient: "ADBE 4ColorGradient", "4colorgradient": "ADBE 4ColorGradient",
    fractalnoise: "ADBE Fractal Noise", noise: "ADBE Noise", turbulentdisplace: "ADBE Turbulent Displace",
    displacementmap: "ADBE Displacement Map", wavewarp: "ADBE Wave Warp", bulge: "ADBE Bulge", twirl: "ADBE Twirl",
    cornerpin: "ADBE Corner Pin", transform: "ADBE Geometry2", motiontile: "ADBE Tile", echo: "ADBE Echo",
    posterizetime: "ADBE Posterize Time", mosaic: "ADBE Mosaic", findedges: "ADBE Find Edges", roughenedges: "ADBE Roughen Edges",
    stroke: "ADBE Stroke", vegas: "ADBE Vegas", grid: "ADBE Grid", checkerboard: "ADBE Checkerboard", circle: "ADBE Circle",
    cellpattern: "ADBE Cell Pattern", audiospectrum: "ADBE AudSpect",
    linearwipe: "ADBE Linear Wipe", radialwipe: "ADBE Radial Wipe", venetianblinds: "ADBE Venetian Blinds",
    setmatte: "ADBE Set Matte3", simplechoker: "ADBE Simple Choker", keylight: "Keylight 906",
    cclightrays: "CC Light Rays", ccparticleworld: "CC Particle World", ccsphere: "CC Sphere", ccpageturn: "CC Page Turn",
    slidercontrol: "ADBE Slider Control", slider: "ADBE Slider Control", checkboxcontrol: "ADBE Checkbox Control",
    colorcontrol: "ADBE Color Control", pointcontrol: "ADBE Point Control", "3dpointcontrol": "ADBE Point3D Control",
    anglecontrol: "ADBE Angle Control", layercontrol: "ADBE Layer Control", dropdownmenucontrol: "ADBE Dropdown Control"
};

L.resolveEffectMatchName = function (layer, name) {
    var parade = L.safe(function () { return layer.property("ADBE Effect Parade"); }, null);
    if (!parade) throw L.err("NO_EFFECTS", "Layer '" + layer.name + "' (" + L.layerType(layer) + ") can't have effects.");
    var s = L.trim(String(name)), ns = L.norm(s), cands = [s], i, fx;
    if (L.EFFECT_ALIASES[ns]) cands.push(L.EFFECT_ALIASES[ns]);
    var all = L.safe(function () { return app.effects; }, []) || [];
    for (i = 0; i < all.length; i++) {
        fx = all[i];
        if (L.norm(fx.displayName) === ns || L.norm(fx.matchName) === ns) cands.push(fx.matchName);
    }
    for (i = 0; i < cands.length; i++) if (L.safe(function () { return parade.canAddProperty(cands[i]); }, false)) return cands[i];
    var names = [];
    for (i = 0; i < all.length; i++) if (all[i].displayName) names.push(all[i].displayName);
    var sug = L.suggest(s, names, 8);
    throw L.err("EFFECT_NOT_FOUND", "No effect '" + s + "' can be added to layer '" + layer.name + "'.",
        (sug.length ? "Close matches: " + sug.join(", ") + ". " : "") + "Use list_effects to search by name; the matchName always works.");
};

L.findEffect = function (layer, ref) {
    var parade = layer.property("ADBE Effect Parade");
    if (!parade || parade.numProperties === 0) throw L.err("EFFECT_NOT_FOUND", "Layer '" + layer.name + "' has no effects.");
    var fx = null;
    if (typeof ref === "number") fx = (ref >= 1 && ref <= parade.numProperties) ? parade.property(ref) : null;
    else fx = L.findChild(parade, ref) || (/^\d+$/.test(String(ref)) ? L.findChild(parade, "#" + ref) : null);
    if (!fx) throw L.err("EFFECT_NOT_FOUND", "No effect '" + ref + "' on layer '" + layer.name + "'.", "Effects: " + L.childSummary(parade).join(", "));
    return fx;
};

L.effectInfo = function (fx, withParams) {
    var o = { index: fx.propertyIndex, name: fx.name, matchName: fx.matchName, path: L.propPath(fx) };
    if (!fx.enabled) o.enabled = false;
    if (withParams) {
        o.params = [];
        for (var i = 1; i <= fx.numProperties; i++) {
            var p = fx.property(i);
            if (p.propertyType !== PropertyType.PROPERTY || p.propertyValueType === PropertyValueType.NO_VALUE) continue;
            var info = { name: p.name, matchName: p.matchName };
            var v = L.safe(function () { return p.value; }, undefined);
            if (v !== undefined && p.propertyValueType !== PropertyValueType.CUSTOM_VALUE) info.value = L.val(v);
            if (L.safe(function () { return p.isDropdownEffect; })) info.options = L.safe(function () { return p.propertyParameters; });
            if (p.numKeys) info.numKeys = p.numKeys;
            o.params.push(info);
        }
    }
    return o;
};

/* ---------------------------------------------------------------- fonts */

L.fontsAvailable = function () { return !!L.safe(function () { return app.fonts && app.fonts.allFonts; }, null); };

/* PostScript name from a PostScript name, full name ("Arial Bold") or family ("Arial"). */
L.resolveFont = function (name) {
    var s = L.trim(String(name));
    if (!L.fontsAvailable()) return s;
    var fams = app.fonts.allFonts, ns = L.norm(s), i, j, f, famHit = null;
    for (i = 0; i < fams.length; i++) {
        for (j = 0; j < fams[i].length; j++) {
            f = fams[i][j];
            if (f.postScriptName === s) return s;
            if (L.norm(f.postScriptName) === ns) return f.postScriptName;
            if (L.norm(f.familyName + " " + f.styleName) === ns || L.norm(L.safe(function () { return f.fullName; }, "")) === ns) return f.postScriptName;
            if (!famHit && L.norm(f.familyName) === ns) famHit = fams[i];
        }
    }
    if (famHit) {
        for (j = 0; j < famHit.length; j++) if (/^(regular|roman|book|normal)$/i.test(famHit[j].styleName)) return famHit[j].postScriptName;
        return famHit[0].postScriptName;
    }
    var cands = [];
    for (i = 0; i < fams.length && cands.length < 3000; i++) cands.push(fams[i][0].familyName);
    var sug = L.suggest(s, cands, 8);
    throw L.err("FONT_NOT_FOUND", "Font '" + s + "' is not installed.", (sug.length ? "Close matches: " + sug.join(", ") + ". " : "") + "Use list_fonts to search.");
};

/* ---------------------------------------------------------------- text */

L.JUSTIFY_ALIASES = { left: "LEFT_JUSTIFY", center: "CENTER_JUSTIFY", centre: "CENTER_JUSTIFY", middle: "CENTER_JUSTIFY", right: "RIGHT_JUSTIFY", justify: "FULL_JUSTIFY_LASTLINE_LEFT", full: "FULL_JUSTIFY_LASTLINE_LEFT" };

L.applyTextDocOptions = function (td, a) {
    if (L.has(a, "text")) td.text = String(a.text).replace(/\r\n|\n/g, "\r");
    if (a.font) td.font = L.resolveFont(a.font);
    if (L.has(a, "font_size")) td.fontSize = L.toNumber(a.font_size, "font_size");
    if (L.has(a, "color")) { td.applyFill = true; td.fillColor = L.toColor(a.color, "color"); }
    if (L.has(a, "stroke_color")) { td.applyStroke = true; td.strokeColor = L.toColor(a.stroke_color, "stroke_color"); }
    if (L.has(a, "stroke_width")) {
        var sw = L.toNumber(a.stroke_width, "stroke_width");
        td.applyStroke = sw > 0;
        if (sw > 0) td.strokeWidth = sw;
    }
    if (L.has(a, "justification")) {
        var key = L.JUSTIFY_ALIASES[L.norm(a.justification)];
        if (!key) throw L.err("BAD_VALUE", "Unknown justification '" + a.justification + "'.", "Use left, center, right or justify.");
        td.justification = ParagraphJustification[key];
    }
    if (L.has(a, "tracking")) td.tracking = L.toNumber(a.tracking, "tracking");
    if (L.has(a, "leading")) { td.autoLeading = false; td.leading = L.toNumber(a.leading, "leading"); }
    if (L.has(a, "all_caps")) td.allCaps = L.toBool(a.all_caps);
    if (L.has(a, "faux_bold")) td.fauxBold = L.toBool(a.faux_bold);
    if (L.has(a, "faux_italic")) td.fauxItalic = L.toBool(a.faux_italic);
    return td;
};

L.textProp = function (layer) {
    if (!(layer instanceof TextLayer)) throw L.err("NOT_TEXT_LAYER", "Layer '" + layer.name + "' is a " + L.layerType(layer) + " layer, not a text layer.");
    return layer.property("ADBE Text Properties").property("ADBE Text Document");
};

L.anchorIsCentered = function (layer) {
    var r = layer.sourceRectAtTime(layer.containingComp.time, false);
    var ap = layer.property("ADBE Transform Group").property("ADBE Anchor Point").value;
    return Math.abs(ap[0] - (r.left + r.width / 2)) < 2 && Math.abs(ap[1] - (r.top + r.height / 2)) < 2;
};

/* Move the anchor to the visual center of the layer content (keeps it animatable-safe). */
L.centerAnchor = function (layer) {
    var tr = layer.property("ADBE Transform Group"), ap = tr.property("ADBE Anchor Point");
    if (ap.numKeys > 0 || L.safe(function () { return ap.expressionEnabled && ap.expression !== ""; })) return false;
    var r = layer.sourceRectAtTime(layer.containingComp.time, false);
    var v = [r.left + r.width / 2, r.top + r.height / 2];
    var cur = ap.value;
    if (cur.length > 2) v.push(cur[2]);
    ap.setValue(v);
    return true;
};

/* Text TextDocument update with font verification. */
L.setTextOptions = function (layer, a) {
    var prop = L.textProp(layer);
    var hasKeys = prop.numKeys > 0;
    var td = L.applyTextDocOptions(prop.value, a);
    if (hasKeys) prop.setValueAtTime(layer.containingComp.time, td);
    else prop.setValue(td);
    if (hasKeys) L.warn("Source Text is keyframed; the change was keyed at the current time (" + L.round(layer.containingComp.time, 3) + "s).");
    if (a.font) {
        var want = L.resolveFont(a.font), got = L.safe(function () { return prop.value.font; }, want);
        if (got !== want) L.warn("Font '" + a.font + "' was requested but After Effects is using '" + got + "'. Use list_fonts to find an installed PostScript name.");
    }
    return prop;
};
