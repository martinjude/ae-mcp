/* 20_inspect.jsx - read-only commands. */

L.capabilities = function () {
    var v = L.aeVersion;
    return {
        layerIds: L.safe(function () { return typeof app.project.layerByID === "function"; }, false) || v >= 22,
        fontsApi: L.fontsAvailable(),
        setTrackMatte: v >= 23,
        compMarkers: v >= 14,
        saveFrameToPng: v >= 13.5,
        dropdownEffects: v >= 17.1,
        javascriptExpressions: v >= 16.0
    };
};

L.register("status", {}, function () {
    var o = {
        aeVersion: app.version,
        language: L.safe(function () { return app.isoLanguage; }, null),
        engineVersion: L.version,
        capabilities: L.capabilities()
    };
    var p = app.project;
    if (p) {
        o.project = {
            name: p.file ? File.decode(p.file.name) : "Untitled Project",
            path: p.file ? p.file.fsName : null,
            numItems: p.numItems,
            unsavedChanges: L.safe(function () { return p.dirty; }, null),
            bitsPerChannel: p.bitsPerChannel,
            expressionEngine: L.safe(function () { return p.expressionEngine; }, null)
        };
        var ai = p.activeItem;
        if (ai && ai instanceof CompItem) o.activeComp = L.compSummary(ai);
        o.compositions = L.namesOf(L.allComps(), 50);
        var refs = L.safe(function () { return L.motionRefs(3, 15); }, []);
        if (refs.length) o.motionReferences = refs;
    }
    return o;
});

L.register("get_project", {}, function (a) {
    var items = L.allItems(), out = [], counts = {}, i, kind, limit = a.limit || 200;
    var filter = a.type && a.type !== "all" ? a.type : null;
    var search = a.search ? L.norm(a.search) : null;
    for (i = 0; i < items.length; i++) {
        kind = L.itemKind(items[i]);
        counts[kind] = (counts[kind] || 0) + 1;
        if (filter && kind !== filter && !(filter === "footage" && (kind === "video" || kind === "image" || kind === "audio" || kind === "solid" || kind === "placeholder"))) continue;
        if (search && L.norm(items[i].name).indexOf(search) < 0) continue;
        if (out.length < limit) out.push(L.itemSummary(items[i]));
    }
    var p = app.project;
    var ai = p.activeItem;
    return {
        project: p.file ? File.decode(p.file.name) : "Untitled Project",
        path: p.file ? p.file.fsName : null,
        activeComp: (ai && ai instanceof CompItem) ? ai.name : null,
        counts: counts,
        items: out,
        truncated: out.length >= limit ? true : undefined
    };
});

L.register("get_composition", {}, function (a) {
    var comp = L.findComp(a.comp);
    var o = L.compSummary(comp);
    o.currentTime = L.round(comp.time, 3);
    o.isActive = app.project.activeItem === comp;
    var include = a.include_layers === undefined ? true : L.toBool(a.include_layers);
    if (include) {
        var max = a.max_layers || 200, layers = [];
        for (var i = 1; i <= comp.numLayers && i <= max; i++) layers.push(L.layerSummary(comp.layer(i)));
        o.layers = layers;
        if (comp.numLayers > max) o.layersTruncated = comp.numLayers - max;
    }
    var sel = comp.selectedLayers, si = [];
    for (var s = 0; s < sel.length; s++) si.push(sel[s].index);
    if (si.length) o.selectedLayers = si;
    var cm = L.safe(function () { return comp.markerProperty; }, null);
    if (cm && cm.numKeys) o.markers = L.markersOf(cm);
    return o;
});

L.markersOf = function (prop) {
    var out = [];
    for (var k = 1; k <= prop.numKeys && k <= 50; k++) {
        var mv = prop.keyValue(k);
        var m = { time: L.round(prop.keyTime(k), 3), comment: mv.comment };
        if (mv.duration) m.duration = L.round(mv.duration, 3);
        out.push(m);
    }
    return out;
};

L.TRANSFORM_KEYS = {
    "ADBE Anchor Point": "anchorPoint", "ADBE Position": "position", "ADBE Position_0": "xPosition",
    "ADBE Position_1": "yPosition", "ADBE Position_2": "zPosition", "ADBE Scale": "scale",
    "ADBE Orientation": "orientation", "ADBE Rotate X": "xRotation", "ADBE Rotate Y": "yRotation",
    "ADBE Rotate Z": "rotation", "ADBE Opacity": "opacity"
};

/* With `comp`, keys that sit between two frames are flagged (offFrame) and counted in L._offFrame. */
L.keyframesOf = function (p, max, comp) {
    var keys = [];
    for (var k = 1; k <= p.numKeys; k++) {
        var t = p.keyTime(k), off = comp && !L.onFrame(t, comp);
        if (off) L._offFrame = (L._offFrame || 0) + 1;
        if (k > (max || 20)) continue;
        var o = { time: L.round(t, 3), value: L.val(p.keyValue(k)), interpolation: L.interpName(p.keyOutInterpolationType(k)) };
        if (off) o.offFrame = true;
        keys.push(o);
    }
    return keys;
};

L.interpName = function (t) {
    if (t === KeyframeInterpolationType.LINEAR) return "linear";
    if (t === KeyframeInterpolationType.HOLD) return "hold";
    return "bezier";
};

L.register("get_layer", {}, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var o = L.layerSummary(layer);
    o.comp = comp.name;
    L._offFrame = 0;
    var tr = layer.property("ADBE Transform Group"), t = {}, i, p;
    var sep = L.safe(function () { return tr.property("ADBE Position").dimensionsSeparated; }, false);
    var is3d = L.safe(function () { return layer.threeDLayer; }, false) || layer instanceof CameraLayer || layer instanceof LightLayer;
    for (i = 1; i <= tr.numProperties; i++) {
        p = tr.property(i);
        var key = L.TRANSFORM_KEYS[p.matchName];
        if (!key) continue;
        if (/^ADBE Position_/.test(p.matchName) && !sep) continue;
        if (p.matchName === "ADBE Position" && sep) continue;
        if ((key === "orientation" || key === "xRotation" || key === "yRotation" || key === "zPosition") && !is3d) continue;
        var entry = { value: L.val(L.safe(function () { return p.value; }, null)) };
        if (p.numKeys) entry.numKeys = p.numKeys;
        if (L.safe(function () { return p.expressionEnabled && p.expression !== ""; })) entry.expression = p.expression;
        t[key] = (entry.numKeys || entry.expression) ? entry : entry.value;
    }
    o.transform = t;
    if (layer instanceof AVLayer && !(layer instanceof TextLayer) && !(layer instanceof ShapeLayer)) {
        o.width = layer.width;
        o.height = layer.height;
    }
    var r = L.safe(function () { return layer.sourceRectAtTime(comp.time, false); }, null);
    if (r) o.bounds = { left: L.round(r.left, 2), top: L.round(r.top, 2), width: L.round(r.width, 2), height: L.round(r.height, 2) };
    if (o.type === "text") o.textDocument = L.textDocToObj(L.textProp(layer).value);
    var bm = L.safe(function () { return layer.blendingMode; }, null);
    if (bm !== null) {
        for (i = 0; i < L.BLEND_KEYS.length; i++) if (BlendingMode[L.BLEND_KEYS[i]] === bm) o.blendMode = L.BLEND_KEYS[i].toLowerCase();
    }
    var fx = L.safe(function () { return layer.property("ADBE Effect Parade"); }, null);
    if (fx && fx.numProperties) {
        o.effects = [];
        for (i = 1; i <= fx.numProperties; i++) o.effects.push(L.effectInfo(fx.property(i), !!a.include_effect_params));
    }
    var masks = L.safe(function () { return layer.property("ADBE Mask Parade"); }, null);
    if (masks && masks.numProperties) {
        o.masks = [];
        for (i = 1; i <= masks.numProperties; i++) {
            var m = masks.property(i);
            o.masks.push({ index: i, name: m.name, mode: L.maskModeName(m.maskMode), inverted: m.inverted });
        }
    }
    var mk = layer.property("ADBE Marker");
    if (mk && mk.numKeys) o.markers = L.markersOf(mk);
    // animated / expression-driven properties anywhere on the layer
    var animated = [];
    (function visit(g) {
        for (var j = 1; j <= g.numProperties && animated.length < 60; j++) {
            var q = g.property(j);
            if (q.propertyType === PropertyType.PROPERTY) {
                var hasExpr = L.safe(function () { return q.expressionEnabled && q.expression !== ""; }, false);
                if (q.numKeys > 0 || hasExpr) {
                    var e = { path: L.propPath(q), name: q.name };
                    if (q.numKeys) { e.numKeys = q.numKeys; e.keyframes = L.keyframesOf(q, a.max_keyframes || 12, comp); }
                    if (hasExpr) { e.expression = q.expression; if (q.expressionError) e.expressionError = q.expressionError; }
                    animated.push(e);
                }
            } else if (q.matchName !== "ADBE Marker") {
                visit(q);
            }
        }
    })(layer);
    if (animated.length) o.animated = animated;
    if (L._offFrame) L.warn(L._offFrame + " keyframe(s) on this layer sit between frames (offFrame), which makes them hard to line up by hand. Fix with edit_keyframes {property: ..., snap_to_frames: true}.");
    var offTimes = [];
    if (!L.onFrame(layer.inPoint, comp)) offTimes.push("inPoint " + L.round(layer.inPoint, 4));
    if (!L.onFrame(layer.outPoint, comp)) offTimes.push("outPoint " + L.round(layer.outPoint, 4));
    if (offTimes.length) L.warn("The layer's " + offTimes.join(" and ") + " fall between frames; set them on frames with set_layer (in_point / out_point).");
    var vr = L.safe(function () { return L.visibleRange(layer, comp, 600); }, null);
    if (vr && !vr.skipped) {
        o.visible = vr.never ? "never between its in and out points" : { from: vr.first, to: vr.last };
        var fd = comp.frameDuration;
        if (!vr.never && (vr.first - layer.inPoint > 2 * fd + 0.0001 || layer.outPoint - vr.last > 3 * fd + 0.0001)) {
            L.warn("The layer spans " + L.round(layer.inPoint, 3) + "-" + L.round(layer.outPoint, 3) + "s but is only visible " + vr.first + "-" + vr.last +
                "s. Trim it to what is on screen: layer_operation {operation: 'trim_to_visible', layers: ['" + layer.name + "']}.");
        }
    }
    return o;
});

L.register("get_properties", {}, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var root = a.path ? L.resolveProperty(layer, a.path, true) : layer;
    var maxDepth = a.depth === undefined ? 3 : a.depth;
    var withValues = a.include_values === undefined ? true : L.toBool(a.include_values);
    var animatedOnly = L.toBool(a.animated_only);
    var search = a.search ? L.norm(a.search) : null;
    var limit = a.limit || 300, out = [], truncated = false;
    if (root.propertyType === PropertyType.PROPERTY) return { layer: layer.name, properties: [L.propInfo(root, true)] };
    function visit(g, depth) {
        for (var i = 1; i <= g.numProperties; i++) {
            if (out.length >= limit) { truncated = true; return; }
            var p = g.property(i), isProp = p.propertyType === PropertyType.PROPERTY;
            if (isProp && p.propertyValueType === PropertyValueType.NO_VALUE) continue;
            var keep = true;
            if (animatedOnly) keep = isProp && (p.numKeys > 0 || L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false));
            if (keep && search) keep = L.norm(p.name).indexOf(search) >= 0 || L.norm(p.matchName).indexOf(search) >= 0;
            if (keep && !(animatedOnly && !isProp)) out.push(L.propInfo(p, withValues));
            if (!isProp && depth < maxDepth) visit(p, depth + 1);
        }
    }
    visit(root, 1);
    return {
        layer: layer.name,
        root: root === layer ? "(layer)" : L.propPath(root),
        note: "Use `path` values with set_property / set_keyframes / set_expression.",
        properties: out,
        truncated: truncated || undefined
    };
});

L.register("list_effects", {}, function (a) {
    var all = L.safe(function () { return app.effects; }, []) || [], out = [], i;
    var search = a.search ? L.norm(a.search) : null, cat = a.category ? L.norm(a.category) : null, limit = a.limit || 60;
    var aliasHits = [];
    if (search) {
        for (var k in L.EFFECT_ALIASES) if (L.EFFECT_ALIASES.hasOwnProperty(k) && k.indexOf(search) >= 0) aliasHits.push(k + " -> " + L.EFFECT_ALIASES[k]);
    }
    for (i = 0; i < all.length && out.length < limit; i++) {
        var fx = all[i];
        if (!fx.displayName) continue;
        if (search && L.norm(fx.displayName).indexOf(search) < 0 && L.norm(fx.matchName).indexOf(search) < 0) continue;
        if (cat && L.norm(fx.category).indexOf(cat) < 0) continue;
        out.push({ name: fx.displayName, matchName: fx.matchName, category: fx.category });
    }
    return {
        note: "Pass `name` or `matchName` to apply_effect. Display names may be localized; matchName always works.",
        englishAliases: aliasHits.length ? aliasHits : undefined,
        effects: out,
        total: all.length
    };
});

L.register("list_fonts", {}, function (a) {
    if (!L.fontsAvailable()) throw L.err("UNSUPPORTED", "Font listing needs After Effects 24.0 or newer.", "Pass a PostScript font name (e.g. 'Arial-BoldMT') directly to the text tools.");
    var fams = app.fonts.allFonts, out = [], search = a.search ? L.norm(a.search) : null, limit = a.limit || 60;
    for (var i = 0; i < fams.length && out.length < limit; i++) {
        var fam = fams[i];
        if (search && L.norm(fam[0].familyName).indexOf(search) < 0) {
            var any = false;
            for (var j = 0; j < fam.length; j++) if (L.norm(fam[j].postScriptName).indexOf(search) >= 0) any = true;
            if (!any) continue;
        }
        var styles = [];
        for (var s = 0; s < fam.length; s++) styles.push({ style: fam[s].styleName, postScriptName: fam[s].postScriptName });
        out.push({ family: fam[0].familyName, styles: styles });
    }
    return { families: out, note: "Use a postScriptName as `font`." };
});

L.register("get_selection", {}, function (a) {
    var p = app.project, ai = p.activeItem, o = {}, i, k;
    var items = L.safe(function () { return p.selection; }, []) || [];
    if (items.length) {
        o.selectedItems = [];
        for (i = 0; i < items.length && i < 50; i++) o.selectedItems.push(L.itemSummary(items[i]));
    }
    if (!(ai && ai instanceof CompItem)) {
        o.activeComp = null;
        o.note = "No composition is active in the viewer, so there are no selected layers or keyframes.";
        return o;
    }
    o.activeComp = ai.name;
    o.currentTime = L.round(ai.time, 3);
    o.workArea = { start: L.round(ai.workAreaStart, 3), duration: L.round(ai.workAreaDuration, 3) };
    var sl = ai.selectedLayers;
    o.selectedLayers = [];
    for (i = 0; i < sl.length; i++) o.selectedLayers.push(L.layerSummary(sl[i]));
    var sp = ai.selectedProperties, props = [], maxKeys = a.max_keyframes || 20;
    for (i = 0; i < sp.length && props.length < 60; i++) {
        var q = sp[i], lyr = L.safe(function () { return q.propertyGroup(q.propertyDepth); }, null);
        if (q.propertyType !== PropertyType.PROPERTY) {
            props.push({ layer: lyr ? lyr.name : null, path: L.propPath(q), name: q.name, group: true });
            continue;
        }
        var info = L.propInfo(q, true);
        info.layer = lyr ? lyr.name : null;
        var keys = L.safe(function () { return q.selectedKeys; }, []) || [];
        if (keys.length) {
            info.selectedKeys = [];
            for (k = 0; k < keys.length && k < maxKeys; k++) {
                info.selectedKeys.push({ index: keys[k], time: L.round(q.keyTime(keys[k]), 3), value: L.val(q.keyValue(keys[k])) });
            }
        }
        props.push(info);
    }
    o.selectedProperties = props;
    if (!sl.length && !props.length) o.note = "Nothing is selected in '" + ai.name + "'. Tools default to the active composition; pass `layer` explicitly.";
    else o.tip = "Tools use the selected layer when `layer` is omitted; edit_keyframes without `property` edits the selected keyframes.";
    return o;
});
