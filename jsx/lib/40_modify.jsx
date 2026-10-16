/* 40_modify.jsx - layer attributes, ordering, effects, text, masks, markers. */

L.BLEND_KEYS = ["NORMAL", "DISSOLVE", "DANCING_DISSOLVE", "DARKEN", "MULTIPLY", "COLOR_BURN", "CLASSIC_COLOR_BURN", "LINEAR_BURN",
    "DARKER_COLOR", "ADD", "LIGHTEN", "SCREEN", "COLOR_DODGE", "CLASSIC_COLOR_DODGE", "LINEAR_DODGE", "LIGHTER_COLOR", "OVERLAY",
    "SOFT_LIGHT", "HARD_LIGHT", "LINEAR_LIGHT", "VIVID_LIGHT", "PIN_LIGHT", "HARD_MIX", "DIFFERENCE", "CLASSIC_DIFFERENCE",
    "EXCLUSION", "SUBTRACT", "DIVIDE", "HUE", "SATURATION", "COLOR", "LUMINOSITY", "STENCIL_ALPHA", "STENCIL_LUMA",
    "SILHOUETE_ALPHA", "SILHOUETTE_LUMA", "ALPHA_ADD", "LUMINESCENT_PREMUL"];

L.MASK_KEYS = ["NONE", "ADD", "SUBTRACT", "INTERSECT", "LIGHTEN", "DARKEN", "DIFFERENCE"];

L.maskModeName = function (m) {
    for (var i = 0; i < L.MASK_KEYS.length; i++) if (MaskMode[L.MASK_KEYS[i]] === m) return L.MASK_KEYS[i].toLowerCase();
    return String(m);
};

L.setTrackMatte = function (layer, comp, spec) {
    var type = (spec && typeof spec === "object") ? spec.type : spec;
    var none = !type || L.norm(type) === "none" || L.norm(type) === "nottrackmatte" || L.norm(type) === "notrackmatte";
    var mt = none ? TrackMatteType.NO_TRACK_MATTE : L.enumValue(TrackMatteType, L.TRACK_MATTE_KEYS, type, "track_matte.type");
    var hasNewApi = L.safe(function () { return typeof layer.setTrackMatte === "function"; }, false) || L.aeVersion >= 23;
    if (none) {
        if (hasNewApi && L.safe(function () { layer.removeTrackMatte(); return true; }, false)) return;
        layer.trackMatteType = TrackMatteType.NO_TRACK_MATTE;
        return;
    }
    var matte = (spec && typeof spec === "object" && L.has(spec, "layer")) ? L.findLayer(comp, spec.layer) : null;
    if (matte && (matte === layer || matte.adjustmentLayer || matte instanceof CameraLayer || matte instanceof LightLayer)) {
        throw L.err("BAD_VALUE", "'" + matte.name + "' can't be used as a track matte.", "Use a different visible layer (shape, text, solid, footage); not the layer itself, an adjustment layer, a camera or a light.");
    }
    if (hasNewApi && matte) {
        layer.setTrackMatte(matte, mt);
        return;
    }
    // Legacy (< AE 2023): the matte must be the layer directly above.
    if (matte && matte.index !== layer.index - 1) matte.moveBefore(layer);
    layer.trackMatteType = mt;
};

L.register("set_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer), changed = [];
    if (L.has(a, "name")) { layer.name = String(a.name); changed.push("name"); }
    if (L.has(a, "enabled")) { layer.enabled = L.toBool(a.enabled); changed.push("enabled"); }
    if (L.has(a, "solo")) { layer.solo = L.toBool(a.solo); changed.push("solo"); }
    if (L.has(a, "shy")) { layer.shy = L.toBool(a.shy); changed.push("shy"); }
    if (L.has(a, "locked")) { layer.locked = L.toBool(a.locked); changed.push("locked"); }
    if (L.has(a, "label")) { layer.label = L.toLabel(a.label); changed.push("label"); }
    if (L.has(a, "three_d")) { layer.threeDLayer = L.toBool(a.three_d); changed.push("threeD"); }
    if (L.has(a, "motion_blur")) { layer.motionBlur = L.toBool(a.motion_blur); changed.push("motionBlur"); }
    if (L.has(a, "guide")) { layer.guideLayer = L.toBool(a.guide); changed.push("guide"); }
    if (L.has(a, "adjustment")) { layer.adjustmentLayer = L.toBool(a.adjustment); changed.push("adjustment"); }
    if (L.has(a, "collapse_transformation")) { layer.collapseTransformation = L.toBool(a.collapse_transformation); changed.push("collapseTransformation"); }
    if (L.has(a, "blend_mode")) { layer.blendingMode = L.enumValue(BlendingMode, L.BLEND_KEYS, a.blend_mode, "blend_mode"); changed.push("blendMode"); }
    if (L.has(a, "stretch")) { layer.stretch = L.toNumber(a.stretch, "stretch"); changed.push("stretch"); }
    if (L.has(a, "start_time")) { layer.startTime = L.snapTime(L.toTime(a.start_time, comp, "start_time"), comp); changed.push("startTime"); }
    if (L.has(a, "in_point") || L.has(a, "out_point")) {
        var inP = L.has(a, "in_point") ? L.snapTime(L.toTime(a.in_point, comp, "in_point"), comp) : layer.inPoint;
        var outP = L.has(a, "out_point") ? L.snapTime(L.toTime(a.out_point, comp, "out_point"), comp) : layer.outPoint;
        if (outP <= inP) throw L.err("BAD_VALUE", "out_point (" + outP + ") must be after in_point (" + inP + ").");
        L.setInOut(layer, inP, outP);
        changed.push("inPoint/outPoint");
    }
    if (L.has(a, "parent")) {
        var none = a.parent === "" || a.parent === 0 || L.norm(a.parent) === "none";
        layer.parent = none ? null : L.findLayer(comp, a.parent);
        changed.push("parent");
    }
    if (L.has(a, "track_matte")) { L.setTrackMatte(layer, comp, a.track_matte); changed.push("trackMatte"); }
    var tr = layer.property("ADBE Transform Group");
    var tmap = { position: "ADBE Position", scale: "ADBE Scale", rotation: "ADBE Rotate Z", opacity: "ADBE Opacity", anchor_point: "ADBE Anchor Point" };
    for (var k in tmap) {
        if (tmap.hasOwnProperty(k) && L.has(a, k)) {
            var p = tr.property(tmap[k]);
            if (!p) throw L.err("BAD_VALUE", "Layer '" + layer.name + "' has no " + k + ".");
            L.setPropValue(p, a[k], comp, a.time);
            changed.push(k);
        }
    }
    if (!changed.length) throw L.err("NOTHING_TO_DO", "No attributes given.", "Pass at least one of: name, enabled, solo, position, scale, rotation, opacity, parent, in_point, out_point, blend_mode, three_d, track_matte...");
    return { changed: changed, layer: L.layerSummary(layer) };
});

L.register("layer_operation", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), op = L.norm(a.operation || ""), layers = L.findLayers(comp, a.layers), i, out = [];
    var byIndex = function (x, y) { return x.index - y.index; };
    layers.sort(byIndex);
    if (op === "duplicate") {
        for (i = 0; i < layers.length; i++) {
            var d = layers[i].duplicate();
            if (a.new_name) d.name = layers.length === 1 ? String(a.new_name) : String(a.new_name) + " " + (i + 1);
            out.push(d);
        }
        return { operation: "duplicate", created: L.summaries(out) };
    }
    if (op === "delete" || op === "remove") {
        var names = [];
        for (i = layers.length - 1; i >= 0; i--) { names.unshift(layers[i].name); layers[i].remove(); }
        return { operation: "delete", deleted: names, remainingLayers: comp.numLayers };
    }
    if (op === "movetotop") { for (i = layers.length - 1; i >= 0; i--) layers[i].moveToBeginning(); }
    else if (op === "movetobottom") { for (i = 0; i < layers.length; i++) layers[i].moveToEnd(); }
    else if (op === "moveup") { for (i = 0; i < layers.length; i++) if (layers[i].index > 1) layers[i].moveBefore(comp.layer(layers[i].index - 1)); }
    else if (op === "movedown") { for (i = layers.length - 1; i >= 0; i--) if (layers[i].index < comp.numLayers) layers[i].moveAfter(comp.layer(layers[i].index + 1)); }
    else if (op === "movebefore" || op === "moveabove") {
        var tb = L.findLayer(comp, a.target);
        for (i = 0; i < layers.length; i++) if (layers[i] !== tb) layers[i].moveBefore(tb);
    } else if (op === "moveafter" || op === "movebelow") {
        var ta = L.findLayer(comp, a.target);
        for (i = layers.length - 1; i >= 0; i--) if (layers[i] !== ta) layers[i].moveAfter(ta);
    } else if (op === "movetoindex") {
        if (layers.length !== 1) throw L.err("BAD_VALUE", "move_to_index works on exactly one layer.");
        var idx = Math.round(L.toNumber(a.index, "index")), ly = layers[0];
        if (idx <= 1) ly.moveToBeginning();
        else if (idx >= comp.numLayers) ly.moveToEnd();
        else if (idx < ly.index) ly.moveBefore(comp.layer(idx));
        else if (idx > ly.index) ly.moveAfter(comp.layer(idx));
    } else if (op === "trimtovisible" || op === "trim") {
        return L.trimToVisible(comp, layers, a);
    } else if (op === "select") {
        if (a.exclusive === undefined || L.toBool(a.exclusive)) for (i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
        for (i = 0; i < layers.length; i++) layers[i].selected = true;
    } else if (op === "deselect") {
        for (i = 0; i < layers.length; i++) layers[i].selected = false;
    } else {
        throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.",
            "Use duplicate, delete, move_to_top, move_to_bottom, move_up, move_down, move_before, move_after, move_to_index, trim_to_visible, select or deselect.");
    }
    return { operation: a.operation, layers: L.summaries(layers), order: L.layerChoices(comp) };
});

L.summaries = function (layers) {
    var out = [];
    for (var i = 0; i < layers.length; i++) out.push(L.layerSummary(layers[i]));
    return out;
};

L.register("precompose_layers", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layers = L.findLayers(comp, a.layers), idx = [], i;
    for (i = 0; i < layers.length; i++) idx.push(layers[i].index);
    idx.sort(function (x, y) { return x - y; });
    var moveAll = a.move_all_attributes === undefined ? true : L.toBool(a.move_all_attributes);
    if (!moveAll && idx.length > 1) throw L.err("BAD_VALUE", "move_all_attributes=false only works with a single layer.");
    var name = a.name || (layers[0].name + " Comp");
    var newComp = comp.layers.precompose(idx, name, moveAll);
    var newLayer = comp.layer(idx[0]);
    if (L.toBool(a.open)) L.openInViewer(newComp);
    return { precomp: L.compSummary(newComp), layer: L.layerSummary(newLayer), comp: comp.name };
});

L.register("set_property", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var p = L.resolveProperty(layer, a.property);
    if (!L.has(a, "value")) throw L.err("BAD_VALUE", "Pass `value`.");
    L.setPropValue(p, a.value, comp, L.has(a, "time") ? a.time : undefined);
    return { layer: layer.name, property: L.propInfo(p, true) };
});

L.register("apply_effect", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var mn = L.resolveEffectMatchName(layer, a.effect);
    var fx = layer.property("ADBE Effect Parade").addProperty(mn);
    var fxIndex = fx.propertyIndex;
    if (a.name) fx.name = String(a.name);
    var errors = [];
    if (a.properties && typeof a.properties === "object") {
        for (var k in a.properties) {
            if (!a.properties.hasOwnProperty(k)) continue;
            try {
                var cur = layer.property("ADBE Effect Parade").property(fxIndex);
                var p = L.findChild(cur, k) || (L.deepFind(cur, k, false)[0] || null);
                if (!p) throw L.err("PROPERTY_NOT_FOUND", "no parameter '" + k + "'");
                L.setPropValue(p, a.properties[k], comp);
            } catch (e) {
                errors.push(k + ": " + L.formatError(e).message);
            }
        }
    }
    var info = L.effectInfo(layer.property("ADBE Effect Parade").property(fxIndex), true);
    if (errors.length) L.warn("Some parameters were not set - " + errors.join(" | ") + ". See `params` for exact names.");
    return { layer: layer.name, effect: info };
});

L.register("manage_effect", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var fx = L.findEffect(layer, a.effect), op = L.norm(a.operation || "");
    var parade = layer.property("ADBE Effect Parade"), idx = fx.propertyIndex, name = fx.name;
    if (op === "remove" || op === "delete") { fx.remove(); return { removed: name, effects: L.childSummary(parade) }; }
    if (op === "enable") fx.enabled = true;
    else if (op === "disable") fx.enabled = false;
    else if (op === "rename") { if (!a.new_name) throw L.err("BAD_VALUE", "Pass `new_name`."); fx.name = String(a.new_name); }
    else if (op === "duplicate") { var d = fx.duplicate(); idx = d.propertyIndex; }
    else if (op === "movetoindex") { fx.moveTo(Math.round(L.toNumber(a.index, "index"))); idx = Math.round(L.toNumber(a.index, "index")); }
    else if (op === "inspect" || op === "get") { /* no change */ }
    else throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.", "Use inspect, remove, enable, disable, rename, duplicate or move_to_index.");
    return { layer: layer.name, effect: L.effectInfo(parade.property(idx), true) };
});

L.register("update_text", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var wasCentered = L.safe(function () { return L.anchorIsCentered(layer); }, false);
    L.setTextOptions(layer, a);
    var recenter = L.has(a, "recenter_anchor") ? L.toBool(a.recenter_anchor) : wasCentered;
    if (recenter) L.centerAnchor(layer);
    return { layer: L.layerSummary(layer), textDocument: L.textDocToObj(L.textProp(layer).value) };
});

L.register("add_mask", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var masks = L.safe(function () { return layer.property("ADBE Mask Parade"); }, null);
    if (!masks) throw L.err("BAD_VALUE", "Layer '" + layer.name + "' (" + L.layerType(layer) + ") can't have masks.");
    var lw = layer.width || comp.width, lh = layer.height || comp.height;
    if (layer instanceof TextLayer) {
        var r0 = layer.sourceRectAtTime(comp.time, false);
        lw = r0.width; lh = r0.height;
    }
    var rect = a.rect ? L.toVector(a.rect, "rect", 4, 4) : [0, 0, lw, lh];
    if (layer instanceof TextLayer && !a.rect) { var r1 = layer.sourceRectAtTime(comp.time, false); rect = [r1.left, r1.top, r1.width, r1.height]; }
    var kind = L.norm(a.shape || "rectangle"), shape;
    if (kind === "rectangle" || kind === "rect") {
        shape = L.toShape({ vertices: [[rect[0], rect[1]], [rect[0] + rect[2], rect[1]], [rect[0] + rect[2], rect[1] + rect[3]], [rect[0], rect[1] + rect[3]]], closed: true });
    } else if (kind === "ellipse" || kind === "circle" || kind === "oval") {
        var e = L.ellipsePoints(rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, rect[2] / 2, rect[3] / 2);
        e.closed = true;
        shape = L.toShape(e);
    } else if (kind === "path") {
        shape = L.toShape({ vertices: a.path_points, closed: L.has(a, "closed") ? a.closed : true });
    } else {
        throw L.err("BAD_VALUE", "Unknown mask shape '" + a.shape + "'.", "Use rectangle, ellipse or path.");
    }
    var m = masks.addProperty("ADBE Mask Atom");
    var mi = m.propertyIndex;
    m.property("ADBE Mask Shape").setValue(shape);
    if (a.name) masks.property(mi).name = String(a.name);
    if (a.mode) masks.property(mi).maskMode = L.enumValue(MaskMode, L.MASK_KEYS, a.mode, "mode");
    if (L.has(a, "inverted")) masks.property(mi).inverted = L.toBool(a.inverted);
    if (L.has(a, "feather")) { var f = L.toNumber(a.feather, "feather"); masks.property(mi).property("ADBE Mask Feather").setValue([f, f]); }
    if (L.has(a, "opacity")) masks.property(mi).property("ADBE Mask Opacity").setValue(L.toNumber(a.opacity, "opacity"));
    if (L.has(a, "expansion")) masks.property(mi).property("ADBE Mask Offset").setValue(L.toNumber(a.expansion, "expansion"));
    var mm = masks.property(mi);
    return { layer: layer.name, mask: { index: mi, name: mm.name, mode: L.maskModeName(mm.maskMode), inverted: mm.inverted, path: L.propPath(mm) } };
});

L.register("add_marker", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), prop, target;
    if (L.has(a, "layer") && a.layer !== "") {
        var layer = L.findLayer(comp, a.layer);
        prop = layer.property("ADBE Marker");
        target = "layer '" + layer.name + "'";
    } else {
        prop = L.safe(function () { return comp.markerProperty; }, null);
        if (!prop) throw L.err("UNSUPPORTED", "Composition markers need After Effects 14.0 or newer; pass `layer` to add a layer marker.");
        target = "composition '" + comp.name + "'";
    }
    var t = L.snapTime(L.has(a, "time") ? L.toTime(a.time, comp) : comp.time, comp, !L.has(a, "time"));
    var mv = new MarkerValue(a.comment ? String(a.comment) : "");
    if (L.has(a, "duration")) mv.duration = L.snapLength(L.toTime(a.duration, comp, "duration"), comp, 0);
    if (a.chapter) mv.chapter = String(a.chapter);
    if (a.url) mv.url = String(a.url);
    if (L.has(a, "label")) L.safe(function () { mv.label = L.toLabel(a.label); });
    prop.setValueAtTime(t, mv);
    return { target: target, time: L.round(t, 3), markers: L.markersOf(prop) };
});

/* ---------------------------------------------------------------- visibility over time */

/* Whether the layer shows anything at time t: own opacity above 0, no zero scale, and (2D layers)
 * bounds that overlap the comp frame. Effects, masks, mattes and text animators are not evaluated. */
L.visibleAt = function (layer, comp, t) {
    var tr = layer.property("ADBE Transform Group");
    var op = L.safe(function () { return tr.property("ADBE Opacity").valueAtTime(t, false); }, 100);
    if (op <= 0.0001) return false;
    var sc = L.safe(function () { return tr.property("ADBE Scale").valueAtTime(t, false); }, null);
    if (sc && (Math.abs(sc[0]) < 0.0001 || Math.abs(sc[1]) < 0.0001)) return false;
    if (layer.adjustmentLayer || L.safe(function () { return layer.threeDLayer; }, false)) return true;
    var b = L.safe(function () { return L.compBounds(layer, t); }, null);
    if (!b) return true;
    if (b.width <= 0.0001 || b.height <= 0.0001) return false;
    return b.right > 0 && b.left < comp.width && b.bottom > 0 && b.top < comp.height;
};

/* Why a layer is skipped by visibility checks (null if it can be checked). */
L.visibilitySkip = function (layer) {
    if (layer instanceof CameraLayer || layer instanceof LightLayer) return "camera/light";
    if (layer.nullLayer) return "null";
    if (!layer.enabled) return "hidden (eye off)";
    if (L.safe(function () { return layer.guideLayer; }, false)) return "guide layer";
    if (L.safe(function () { return layer.isTrackMatte; }, false)) return "used as a track matte";
    if (L.safe(function () { return !layer.hasVideo; }, false)) return "no video (audio only)";
    return null;
};

/* First and last frame where the layer is visible within its in/out range, sampling at most
 * `maxSamples` frames per direction. {first, last} in seconds, {never: true}, or {skipped: reason}. */
L.visibleRange = function (layer, comp, maxSamples) {
    var why = L.visibilitySkip(layer);
    if (why) return { skipped: why };
    var fd = comp.frameDuration, f0 = Math.ceil(layer.inPoint / fd - 0.001), f1 = Math.ceil(layer.outPoint / fd - 0.001) - 1;
    if (f1 < f0) return { never: true };
    var step = Math.max(1, Math.ceil((f1 - f0 + 1) / (maxSamples || 2000))), f, first = null, last = null;
    for (f = f0; f <= f1; f += step) if (L.visibleAt(layer, comp, f * fd)) { first = f; break; }
    if (first === null) return { never: true };
    // refine a coarse hit: the frame just before may already be visible
    while (step > 1 && first > f0 && L.visibleAt(layer, comp, (first - 1) * fd)) first--;
    for (f = f1; f >= first; f -= step) if (L.visibleAt(layer, comp, f * fd)) { last = f; break; }
    while (step > 1 && last < f1 && L.visibleAt(layer, comp, (last + 1) * fd)) last++;
    return { first: L.round(first * fd, 4), last: L.round(last * fd, 4), firstFrame: first, lastFrame: last };
};

/* layer_operation trim_to_visible: cut the layer's in/out to the frames where it can be seen. The
 * frame before it appears and the frame after it disappears are kept, so entrance/exit keyframes
 * stay on the layer's first frame and at its end. Never extends a layer. */
L.trimToVisible = function (comp, layers, a) {
    var fd = comp.frameDuration, pad = L.has(a, "pad") ? L.snapLength(L.toTime(a.pad, comp, "pad"), comp, 0) : 0;
    var out = [], skipped = [], unchanged = [], t0 = new Date().getTime();
    for (var i = 0; i < layers.length; i++) {
        var ly = layers[i];
        if (new Date().getTime() - t0 > 20000) { skipped.push(ly.name + " (time budget reached; call again)"); continue; }
        if (ly.locked) { skipped.push(ly.name + " (locked)"); continue; }
        var r = L.visibleRange(ly, comp, 2000);
        if (r.skipped) { skipped.push(ly.name + " (" + r.skipped + ")"); continue; }
        if (r.never) { skipped.push(ly.name + " (never visible between its in and out points: delete it or check it)"); continue; }
        var newIn = Math.max(ly.inPoint, (r.firstFrame - 1) * fd - pad);
        var newOut = Math.min(ly.outPoint, (r.lastFrame + 2) * fd + pad);
        if (newIn - ly.inPoint < fd / 2 && ly.outPoint - newOut < fd / 2) { unchanged.push(ly.name); continue; }
        var was = { inPoint: L.round(ly.inPoint, 3), outPoint: L.round(ly.outPoint, 3) };
        L.setInOut(ly, L.snapTime(newIn, comp, true), L.snapTime(newOut, comp, true));
        out.push({ index: ly.index, name: ly.name, was: was, now: { inPoint: L.round(ly.inPoint, 3), outPoint: L.round(ly.outPoint, 3) }, visible: { from: r.first, to: r.last } });
    }
    return {
        operation: "trim_to_visible", trimmed: out, alreadyTight: unchanged.length ? unchanged : undefined, skipped: skipped.length ? skipped : undefined,
        note: "Visibility = own opacity > 0, scale not 0 and (2D) bounds overlapping the frame; effects, masks, mattes and text animators are not evaluated."
    };
};
