/* 00_core.jsx - namespace, errors, coercion and serialization helpers.
 *
 * The files in jsx/lib are concatenated (in filename order) by the MCP server into one
 * function body that receives `L` (the library object). ExtendScript is ES3:
 * no let/const, arrow functions, JSON, Array#forEach/map/indexOf, String#trim.
 * Run `npm run check:jsx` after editing.
 */

L.commands = {};
L._warnings = [];
L._snapped = [];
L.aeVersion = parseFloat(app.version);

L.register = function (name, opts, fn) {
    L.commands[name] = { fn: fn, undo: !!(opts && opts.undo) };
};

/* State that survives engine reloads (kept on $.global). */
L.state = function () {
    if (!$.global.AEMCP_STATE) $.global.AEMCP_STATE = { lastCompId: null };
    return $.global.AEMCP_STATE;
};

/* ---------------------------------------------------------------- errors */

L.err = function (code, message, hint, details) {
    var e = { aemcp: true, code: code, message: message };
    if (hint) e.hint = hint;
    if (details !== undefined) e.details = details;
    return e;
};

L.hintForAEError = function (msg) {
    var m = String(msg).toLowerCase();
    if (m.indexOf("keyframe") >= 0) return "The property is animated. Pass a time to set a keyframe, or call remove_keyframes first.";
    if (m.indexOf("invalid") >= 0 && m.indexOf("object") >= 0) return "An After Effects object became invalid (often after adding or removing properties). Inspect again with get_layer / get_properties and retry.";
    if (m.indexOf("separat") >= 0) return "Position dimensions are separated: set 'X Position' and 'Y Position' instead of 'Position'.";
    if (m.indexOf("hidden") >= 0) return "The property is hidden in the layer's current state (for example 3D-only properties on a 2D layer).";
    if (m.indexOf("range") >= 0) return "The value is out of the property's allowed range. Use get_properties to see min/max.";
    return undefined;
};

L.formatError = function (e) {
    if (e && e.aemcp) return { code: e.code, message: e.message, hint: e.hint, details: e.details };
    var msg = (e && e.message) ? e.message : String(e);
    var out = { code: "AE_ERROR", message: msg };
    if (e && e.line) out.line = e.line;
    var h = L.hintForAEError(msg);
    if (h) out.hint = h;
    return out;
};

L.warn = function (msg) { L._warnings.push(msg); };

/* Per-command bookkeeping shared by dispatch and batch: warnings, frame snapping, comp switches. */
L.beginCommand = function (modifying) {
    L._warnings = [];
    L._snapped = [];
    L._modifying = !!modifying;
    L._compSwitchWarned = false;
};

/* Turn the times moved onto frames so far into one warning (so the model learns the grid). */
L.flushSnaps = function () {
    var s = L._snapped;
    if (s && s.length) {
        var ex = [];
        for (var i = 0; i < s.length && i < 3; i++) ex.push(L.round(s[i].from, 4) + "s -> " + L.round(s[i].to, 4) + "s (frame " + s[i].frame + ")");
        L.warn(s.length + " time(s) moved to the nearest whole frame at " + L.round(s[0].fps, 3) + " fps: " + ex.join(", ") + (s.length > 3 ? ", ..." : "") +
            ". Keyframes and layer times always land on frames; pass frames ('12f') or multiples of 1/" + L.round(s[0].fps, 3) + " s to get exactly what you mean.");
    }
    L._snapped = [];
};

L.endCommand = function () {
    L.flushSnaps();
    var st = L.state();
    st.lastAt = new Date().getTime();
    var ai = L.safe(function () { return app.project.activeItem; }, null);
    st.activeAfter = (ai && ai instanceof CompItem) ? ai.id : null;
};

L.dispatch = function (name, args) {
    var c = L.commands[name];
    if (!c) throw L.err("UNKNOWN_COMMAND", "Unknown command '" + name + "'.", "The MCP server and the AE engine are out of sync; restart the MCP server.");
    if (!app.project && name !== "status") app.newProject();
    L.beginCommand(c.undo);
    var result;
    if (c.undo) app.beginUndoGroup("AE MCP: " + name);
    try {
        result = c.fn(args || {});
    } finally {
        if (c.undo) app.endUndoGroup();
        L.endCommand();
    }
    if (L._warnings.length) {
        if (result && typeof result === "object" && !(result instanceof Array)) result.warnings = L._warnings;
        else result = { result: result, warnings: L._warnings };
    }
    return result;
};

/* ---------------------------------------------------------------- frame grid */

L.frameOf = function (t, comp) { return Math.round(t / comp.frameDuration); };

/* Times the engine writes (keyframes, layer in/out, markers) land on the comp's frame grid:
 * sub-frame keys look fine to a script but break manual syncing in the timeline. `quiet` skips
 * the "moved to a frame" note (for times that are only read, e.g. frame captures). */
L.snapTime = function (t, comp, quiet) {
    if (!comp || !comp.frameDuration || typeof t !== "number" || !isFinite(t)) return t;
    var f = L.frameOf(t, comp), s = f * comp.frameDuration;
    if (!quiet && Math.abs(s - t) > 1e-6 && L._snapped) L._snapped.push({ from: t, to: s, frame: f, fps: comp.frameRate });
    return s;
};

/* A length (duration, step) as a whole number of frames, at least `minFrames`. */
L.snapLength = function (d, comp, minFrames) {
    if (!comp || !comp.frameDuration) return d;
    var f = Math.max(minFrames === undefined ? 0 : minFrames, Math.round(d / comp.frameDuration));
    return f * comp.frameDuration;
};

/* Setting inPoint can drag outPoint along (synthetic layers keep their length in AE 2026): set the
 * in point, then put the out point back where it was (or where asked). */
L.setInOut = function (layer, inP, outP) {
    var o = (outP === undefined || outP === null) ? layer.outPoint : outP;
    if (inP >= layer.outPoint) { layer.outPoint = o; layer.inPoint = inP; }
    else layer.inPoint = inP;
    if (Math.abs(layer.outPoint - o) > 1e-6) layer.outPoint = o;
};

L.onFrame = function (t, comp) {
    return Math.abs(t / comp.frameDuration - Math.round(t / comp.frameDuration)) < 0.001;
};

/* ---------------------------------------------------------------- utilities */

L.has = function (o, k) { return o !== null && o !== undefined && o[k] !== undefined && o[k] !== null; };
L.trim = function (s) { return String(s).replace(/^\s+|\s+$/g, ""); };
L.norm = function (s) { return String(s).toLowerCase().replace(/[\s_\-\.\/&]+/g, ""); };
L.isArray = function (v) { return v instanceof Array; };
L.safe = function (fn, dflt) { try { return fn(); } catch (e) { return dflt; } };

L.indexOf = function (arr, v) {
    for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
    return -1;
};

L.round = function (n, places) {
    if (typeof n !== "number" || !isFinite(n)) return n;
    var f = Math.pow(10, places === undefined ? 4 : places);
    return Math.round(n * f) / f;
};

L.describe = function (v) {
    if (v === null || v === undefined) return String(v);
    if (v instanceof Array) return "[" + v.join(", ") + "]";
    if (typeof v === "string") return "'" + v + "'";
    return String(v);
};

L.levenshtein = function (a, b) {
    var i, j, prev = [], cur;
    for (j = 0; j <= b.length; j++) prev.push(j);
    for (i = 1; i <= a.length; i++) {
        cur = [i];
        for (j = 1; j <= b.length; j++) {
            cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)));
        }
        prev = cur;
    }
    return prev[b.length];
};

/* Closest candidate strings to `input` (substring matches first, then small edit distance). */
L.suggest = function (input, candidates, max) {
    var n = L.norm(input), out = [], scored = [], i, c, cn, d;
    max = max || 5;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        cn = L.norm(c);
        if (cn.indexOf(n) >= 0 || (cn.length > 2 && n.indexOf(cn) >= 0)) { if (L.indexOf(out, c) < 0) out.push(c); continue; }
        d = L.levenshtein(n, cn);
        if (d <= Math.max(2, Math.floor(n.length / 3))) scored.push({ c: c, d: d });
    }
    scored.sort(function (x, y) { return x.d - y.d; });
    for (i = 0; i < scored.length && out.length < max; i++) if (L.indexOf(out, scored[i].c) < 0) out.push(scored[i].c);
    return out.slice(0, max);
};

L.expandPath = function (p) {
    var s = L.trim(p);
    if (s.charAt(0) === "~") s = Folder("~").fsName + s.substr(1);
    return s;
};

/* ---------------------------------------------------------------- coercion */

L.toNumber = function (v, label) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "string" && L.trim(v) !== "" && !isNaN(Number(v))) return Number(v);
    if (v instanceof Array && v.length === 1) return L.toNumber(v[0], label);
    throw L.err("BAD_VALUE", "Expected a number for " + label + ", got " + L.describe(v) + ".");
};

L.toBool = function (v) {
    if (typeof v === "string") {
        var s = L.trim(v).toLowerCase();
        return !(s === "false" || s === "0" || s === "no" || s === "off" || s === "");
    }
    return !!v;
};

/* Accepts arrays, "[1, 2]", "1,2" or "1 2". */
L.toArray = function (v, label) {
    if (v instanceof Array) {
        var out = [];
        for (var i = 0; i < v.length; i++) out.push(L.toNumber(v[i], label));
        return out;
    }
    if (typeof v === "string") {
        var parts = L.trim(v).replace(/^\[|\]$/g, "").split(/[\s,;]+/);
        var arr = [];
        for (var j = 0; j < parts.length; j++) if (parts[j] !== "") arr.push(L.toNumber(parts[j], label));
        if (arr.length) return arr;
    }
    if (typeof v === "object" && v !== null && L.has(v, "x") && L.has(v, "y")) {
        var o = [L.toNumber(v.x, label), L.toNumber(v.y, label)];
        if (L.has(v, "z")) o.push(L.toNumber(v.z, label));
        return o;
    }
    throw L.err("BAD_VALUE", "Expected an array of numbers for " + label + ", got " + L.describe(v) + ".", "Example: [960, 540]");
};

L.toVector = function (v, label, minLen, maxLen) {
    var a = L.toArray(v, label);
    if (a.length < minLen || a.length > maxLen) {
        throw L.err("BAD_VALUE", label + " needs " + (minLen === maxLen ? minLen : minLen + "-" + maxLen) + " numbers, got " + a.length + ".");
    }
    return a;
};

L.COLORS = {
    white: [1, 1, 1], black: [0, 0, 0], red: [1, 0, 0], green: [0, 0.5, 0], lime: [0, 1, 0],
    blue: [0, 0, 1], yellow: [1, 1, 0], cyan: [0, 1, 1], magenta: [1, 0, 1], orange: [1, 0.5, 0],
    purple: [0.5, 0, 0.5], pink: [1, 0.75, 0.8], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5],
    lightgray: [0.83, 0.83, 0.83], darkgray: [0.25, 0.25, 0.25], navy: [0, 0, 0.5], teal: [0, 0.5, 0.5],
    gold: [1, 0.84, 0], brown: [0.55, 0.27, 0.07], beige: [0.96, 0.96, 0.86], transparent: [0, 0, 0]
};

/* Returns [r, g, b] in 0-1. Accepts '#RGB', '#RRGGBB', 'rgb(...)', names, [r,g,b] in 0-1 or 0-255. */
L.toColor = function (v, label) {
    label = label || "color";
    var arr;
    if (typeof v === "string") {
        var s = L.trim(v).toLowerCase().replace(/\s+/g, "");
        if (L.COLORS[s]) return L.COLORS[s].slice(0);
        var m = s.match(/^(#|0x)?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
        if (m) {
            var h = m[2];
            if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
            return [parseInt(h.substr(0, 2), 16) / 255, parseInt(h.substr(2, 2), 16) / 255, parseInt(h.substr(4, 2), 16) / 255];
        }
        var rgb = s.match(/^rgba?\(([^\)]*)\)$/);
        arr = L.toArray(rgb ? rgb[1] : s, label);
    } else {
        arr = L.toArray(v, label);
    }
    if (arr.length < 3) throw L.err("BAD_VALUE", label + " needs 3 components.", "Use '#FF8800', 'white' or [1, 0.5, 0].");
    var big = arr[0] > 1 || arr[1] > 1 || arr[2] > 1;
    var out = [];
    for (var i = 0; i < 3; i++) out.push(Math.max(0, Math.min(1, big ? arr[i] / 255 : arr[i])));
    return out;
};

/* Seconds from: number, "1.5s", "12f" (frames), "500ms", "MM:SS", "HH:MM:SS", "HH:MM:SS:FF". */
L.toTime = function (v, comp, label) {
    label = label || "time";
    var fps = comp ? comp.frameRate : 30;
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string") {
        var s = L.trim(v).toLowerCase(), m;
        if ((m = s.match(/^(-?\d+(\.\d+)?)\s*(f|fr|frames?)$/))) return parseFloat(m[1]) / fps;
        if ((m = s.match(/^(-?\d+(\.\d+)?)\s*ms$/))) return parseFloat(m[1]) / 1000;
        if ((m = s.match(/^(-?\d+(\.\d+)?)\s*(s|sec|secs|seconds?)?$/))) return parseFloat(m[1]);
        if (/^\d+(:\d+(\.\d+)?){1,3}$/.test(s)) {
            var p = s.split(":"), n = [];
            for (var i = 0; i < p.length; i++) n.push(parseFloat(p[i]));
            if (n.length === 2) return n[0] * 60 + n[1];
            if (n.length === 3) return n[0] * 3600 + n[1] * 60 + n[2];
            return n[0] * 3600 + n[1] * 60 + n[2] + n[3] / fps;
        }
    }
    throw L.err("BAD_VALUE", "Can't read " + label + " from " + L.describe(v) + ".", "Use seconds (e.g. 1.5), frames ('12f') or timecode ('00:00:01:15').");
};

/* Resolve a friendly enum name ("soft light") against an AE enum object using a list of keys. */
L.enumValue = function (enumObj, keys, input, label) {
    var key = L.trim(String(input)).toUpperCase().replace(/[\s\-]+/g, "_");
    for (var i = 0; i < keys.length; i++) {
        if ((keys[i] === key || keys[i].replace(/_/g, "") === key.replace(/_/g, "")) && enumObj[keys[i]] !== undefined) return enumObj[keys[i]];
    }
    var allowed = [];
    for (var j = 0; j < keys.length; j++) allowed.push(keys[j].toLowerCase());
    throw L.err("BAD_VALUE", "Unknown " + label + " '" + input + "'.", "Allowed values: " + allowed.join(", "));
};

/* ---------------------------------------------------------------- serialization */

L.JUSTIFY_KEYS = ["LEFT_JUSTIFY", "CENTER_JUSTIFY", "RIGHT_JUSTIFY", "FULL_JUSTIFY_LASTLINE_LEFT", "FULL_JUSTIFY_LASTLINE_CENTER", "FULL_JUSTIFY_LASTLINE_RIGHT", "FULL_JUSTIFY_LASTLINE_FULL"];

L.justificationName = function (j) {
    for (var i = 0; i < L.JUSTIFY_KEYS.length; i++) {
        if (ParagraphJustification[L.JUSTIFY_KEYS[i]] === j) return L.JUSTIFY_KEYS[i].replace("_JUSTIFY", "").toLowerCase();
    }
    return String(j);
};

L.textDocToObj = function (td) {
    var o = { text: String(td.text).replace(/\r/g, "\n") };
    o.font = L.safe(function () { return td.font; });
    o.fontSize = L.safe(function () { return L.round(td.fontSize, 2); });
    if (L.safe(function () { return td.applyFill; })) o.fillColor = L.val(td.fillColor);
    if (L.safe(function () { return td.applyStroke; })) {
        o.strokeColor = L.val(td.strokeColor);
        o.strokeWidth = L.safe(function () { return td.strokeWidth; });
    }
    o.justification = L.safe(function () { return L.justificationName(td.justification); });
    o.tracking = L.safe(function () { return td.tracking; });
    if (L.safe(function () { return td.boxText; })) o.boxSize = L.val(td.boxTextSize);
    return o;
};

/* Plain-JSON version of an AE property value. */
L.val = function (v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return L.round(v);
    if (typeof v === "string" || typeof v === "boolean") return v;
    if (v instanceof Array) {
        var out = [];
        for (var i = 0; i < v.length; i++) out.push(L.val(v[i]));
        return out;
    }
    if (v instanceof TextDocument) return L.textDocToObj(v);
    if (v instanceof Shape) {
        return { vertices: L.val(v.vertices), inTangents: L.val(v.inTangents), outTangents: L.val(v.outTangents), closed: v.closed };
    }
    if (v instanceof MarkerValue) return { comment: v.comment, duration: L.round(v.duration), chapter: v.chapter, url: v.url };
    return String(v);
};

L.PVT_NAMES = ["NO_VALUE", "ThreeD_SPATIAL", "ThreeD", "TwoD_SPATIAL", "TwoD", "OneD", "COLOR", "CUSTOM_VALUE", "MARKER", "LAYER_INDEX", "MASK_INDEX", "SHAPE", "TEXT_DOCUMENT"];

L.valueTypeName = function (p) {
    var t = p.propertyValueType;
    for (var i = 0; i < L.PVT_NAMES.length; i++) {
        if (PropertyValueType[L.PVT_NAMES[i]] === t) return L.PVT_NAMES[i].toLowerCase();
    }
    return String(t);
};

L.compSummary = function (c) {
    var o = {
        id: c.id, name: c.name, width: c.width, height: c.height,
        pixelAspect: L.round(c.pixelAspect), frameRate: L.round(c.frameRate, 3),
        duration: L.round(c.duration, 3), durationFrames: Math.round(c.duration * c.frameRate),
        numLayers: c.numLayers, bgColor: L.val(c.bgColor)
    };
    if (c.workAreaStart !== 0 || Math.abs(c.workAreaDuration - c.duration) > 0.0001) {
        o.workArea = { start: L.round(c.workAreaStart, 3), duration: L.round(c.workAreaDuration, 3) };
    }
    if (c.displayStartTime) o.displayStartTime = L.round(c.displayStartTime, 3);
    if (c.parentFolder && c.parentFolder !== app.project.rootFolder) o.folder = c.parentFolder.name;
    return o;
};

L.itemKind = function (item) {
    if (item instanceof CompItem) return "composition";
    if (item instanceof FolderItem) return "folder";
    if (item instanceof FootageItem) {
        var ms = item.mainSource;
        if (ms instanceof SolidSource) return "solid";
        if (ms instanceof PlaceholderSource) return "placeholder";
        if (!item.hasVideo && item.hasAudio) return "audio";
        if (ms instanceof FileSource && ms.isStill) return "image";
        return "video";
    }
    return "item";
};

L.itemSummary = function (item) {
    var kind = L.itemKind(item);
    if (kind === "composition") {
        var c = L.compSummary(item);
        c.type = "composition";
        return c;
    }
    var o = { id: item.id, name: item.name, type: kind };
    if (item.parentFolder && item.parentFolder !== app.project.rootFolder) o.folder = item.parentFolder.name;
    if (kind === "folder") { o.numItems = item.numItems; return o; }
    if (item.hasVideo) { o.width = item.width; o.height = item.height; }
    if (kind === "video" || kind === "audio") o.duration = L.round(item.duration, 3);
    if (kind === "video") o.frameRate = L.round(item.frameRate, 3);
    if (item.file) o.file = item.file.fsName;
    if (item.footageMissing) o.missing = true;
    return o;
};

L.layerType = function (layer) {
    if (layer instanceof TextLayer) return "text";
    if (layer instanceof ShapeLayer) return "shape";
    if (layer instanceof CameraLayer) return "camera";
    if (layer instanceof LightLayer) return "light";
    if (layer instanceof AVLayer) {
        if (layer.nullLayer) return "null";
        if (layer.adjustmentLayer) return "adjustment";
        var src = layer.source;
        if (src instanceof CompItem) return "precomp";
        if (src instanceof FootageItem) {
            var k = L.itemKind(src);
            return k === "placeholder" ? "footage" : k;
        }
        return "av";
    }
    return "layer";
};

L.isLayer = function (v) {
    return v instanceof AVLayer || v instanceof TextLayer || v instanceof ShapeLayer || v instanceof CameraLayer || v instanceof LightLayer;
};

L.layerId = function (layer) {
    return L.safe(function () { return (typeof layer.id === "number") ? layer.id : null; }, null);
};

L.TRACK_MATTE_KEYS = ["ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED", "NO_TRACK_MATTE"];

L.layerSummary = function (layer) {
    var o = { index: layer.index, name: layer.name, type: L.layerType(layer) };
    var id = L.layerId(layer);
    if (id !== null) o.id = id;
    o.inPoint = L.round(layer.inPoint, 3);
    o.outPoint = L.round(layer.outPoint, 3);
    if (layer.startTime !== layer.inPoint) o.startTime = L.round(layer.startTime, 3);
    if (!layer.enabled) o.enabled = false;
    if (layer.solo) o.solo = true;
    if (layer.locked) o.locked = true;
    if (layer.shy) o.shy = true;
    if (layer.selected) o.selected = true;
    if (layer.label) o.label = layer.label;
    if (layer.parent) o.parent = { index: layer.parent.index, name: layer.parent.name };
    if (L.safe(function () { return layer.threeDLayer; })) o.threeD = true;
    if (L.safe(function () { return layer.guideLayer; })) o.guide = true;
    var src = L.safe(function () { return layer.source; });
    if (src) o.source = src.name;
    var fx = L.safe(function () { return layer.property("ADBE Effect Parade"); });
    if (fx && fx.numProperties) o.numEffects = fx.numProperties;
    var masks = L.safe(function () { return layer.property("ADBE Mask Parade"); });
    if (masks && masks.numProperties) o.numMasks = masks.numProperties;
    if (L.safe(function () { return layer.hasTrackMatte; })) {
        var tm = L.safe(function () { return layer.trackMatteType; });
        for (var i = 0; i < L.TRACK_MATTE_KEYS.length; i++) if (TrackMatteType[L.TRACK_MATTE_KEYS[i]] === tm) o.trackMatte = L.TRACK_MATTE_KEYS[i].toLowerCase();
        var tml = L.safe(function () { return layer.trackMatteLayer; });
        if (tml) o.trackMatteLayer = tml.name;
    }
    if (L.safe(function () { return layer.isTrackMatte; })) o.isTrackMatte = true;
    if (o.type === "text") {
        var t = L.safe(function () { return String(layer.property("ADBE Text Properties").property("ADBE Text Document").value.text); }, "");
        o.text = t.length > 80 ? t.substr(0, 77) + "..." : t;
        o.text = o.text.replace(/\r/g, "\n");
    }
    return o;
};

/* Generic conversion of anything (incl. AE objects) into JSON-safe data, for run_extendscript. */
L.toPlain = function (v, depth) {
    if (depth === undefined) depth = 3;
    if (v === undefined || v === null) return null;
    var t = typeof v;
    if (t === "number") return isFinite(v) ? v : null;
    if (t === "string" || t === "boolean") return v;
    if (t === "function") return "[function]";
    if (v instanceof Array) {
        var a = [];
        for (var i = 0; i < v.length && i < 500; i++) a.push(L.toPlain(v[i], depth - 1));
        return a;
    }
    try {
        if (v instanceof CompItem || v instanceof FootageItem || v instanceof FolderItem) return L.itemSummary(v);
        if (L.isLayer(v)) return L.layerSummary(v);
        if (v instanceof Property || v instanceof PropertyGroup) return L.propInfo(v, true);
        if (v instanceof TextDocument || v instanceof Shape || v instanceof MarkerValue) return L.val(v);
        if (v instanceof File || v instanceof Folder) return v.fsName;
    } catch (e) { /* fall through */ }
    if (depth <= 0) return String(v);
    var o = {}, n = 0;
    for (var k in v) {
        if (n++ > 100) break;
        try { o[k] = L.toPlain(v[k], depth - 1); } catch (e2) { o[k] = "[unreadable]"; }
    }
    return o;
};

/* ---------------------------------------------------------------- JSON + panel entry point */

/* ExtendScript has no JSON. Non-ASCII is escaped so the text survives any transport (evalScript, files). */
L.quote = function (s) {
    return "\"" + String(s).replace(/[\\"\u0000-\u001f\u007f-\uffff]/g, function (c) {
        if (c === "\"") return "\\\"";
        if (c === "\\") return "\\\\";
        if (c === "\n") return "\\n";
        if (c === "\r") return "\\r";
        if (c === "\t") return "\\t";
        return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
    }) + "\"";
};

L.stringify = function (v, depth) {
    depth = depth || 0;
    if (depth > 60 || v === null || v === undefined) return "null";
    var t = typeof v, i, parts;
    if (t === "number") return isFinite(v) ? String(v) : "null";
    if (t === "boolean") return v ? "true" : "false";
    if (t === "string") return L.quote(v);
    if (t === "function") return "null";
    if (v instanceof Array) {
        parts = [];
        for (i = 0; i < v.length; i++) parts.push(L.stringify(v[i], depth + 1));
        return "[" + parts.join(",") + "]";
    }
    parts = [];
    for (var k in v) {
        if (!v.hasOwnProperty(k)) continue;
        var x = v[k];
        if (x === undefined || typeof x === "function") continue;
        parts.push(L.quote(String(k)) + ":" + L.stringify(x, depth + 1));
    }
    return "{" + parts.join(",") + "}";
};

/* What the panel shows about the open project (cheap: no scan). */
L.projectInfo = function () {
    var out = { name: null, path: null, dirty: false, comp: null };
    try {
        if (!app.project) return out;
        out.name = app.project.file ? File.decode(app.project.file.name) : "Untitled Project";
        out.path = app.project.file ? app.project.file.fsName : null;
        out.dirty = !!app.project.dirty;
        var ai = app.project.activeItem;
        if (ai && ai instanceof CompItem) out.comp = ai.name;
    } catch (e) { /* no project */ }
    return out;
};

/* Entry point for the CEP panel: one request in, one JSON string out (the panel writes the response file). */
L.run = function (command, argsJson) {
    var t0 = new Date().getTime(), resp;
    try {
        var args = argsJson ? eval("(" + argsJson + ")") : {};
        resp = { ok: true, result: command === "__project_info" ? L.projectInfo() : L.dispatch(command, args) };
    } catch (e) {
        resp = { ok: false, error: L.formatError(e) };
    }
    resp.durationMs = new Date().getTime() - t0;
    resp.project = L.projectInfo();
    try { return L.stringify(resp); } catch (e2) {
        return L.stringify({ ok: false, error: { code: "SERIALIZE_FAILED", message: String(e2) }, durationMs: resp.durationMs });
    }
};
