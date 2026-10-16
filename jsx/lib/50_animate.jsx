/* 50_animate.jsx - keyframes, easing, expressions and ready-made animations. */

L.easeCount = function (p) {
    var T = PropertyValueType, t = p.propertyValueType;
    if (t === T.TwoD) return 2;
    if (t === T.ThreeD) return 3;
    return 1;
};

L.EASING_HELP = "Use linear, ease (slow in and out), ease_in (slows down arriving at the keyframe), ease_out (starts slowly leaving it) or hold.";

/* Apply an easing name to keyframe k. "ease_in" eases the incoming side, "ease_out" the outgoing side. */
L.applyEasing = function (p, k, easing, influence) {
    var KIT = KeyframeInterpolationType, e = L.norm(easing || "linear");
    if (e === "hold") {
        if (p.isInterpolationTypeValid(KIT.HOLD)) p.setInterpolationTypeAtKey(k, KIT.HOLD, KIT.HOLD);
        return;
    }
    if (!p.isInterpolationTypeValid(KIT.LINEAR)) return; // hold-only properties such as Source Text
    if (e === "linear") { p.setInterpolationTypeAtKey(k, KIT.LINEAR, KIT.LINEAR); return; }
    var both = e === "ease" || e === "easyease" || e === "easeinout" || e === "smooth";
    var easeIn = both || e === "easein";
    var easeOut = both || e === "easeout";
    if (!easeIn && !easeOut) throw L.err("BAD_VALUE", "Unknown easing '" + easing + "'.", L.EASING_HELP);
    if (!p.isInterpolationTypeValid(KIT.BEZIER)) { p.setInterpolationTypeAtKey(k, KIT.LINEAR, KIT.LINEAR); return; }
    var inType = easeIn ? KIT.BEZIER : KIT.LINEAR, outType = easeOut ? KIT.BEZIER : KIT.LINEAR;
    var inf = Math.max(0.1, Math.min(100, influence || 33.33));
    p.setInterpolationTypeAtKey(k, KIT.BEZIER, KIT.BEZIER);
    var counts = [L.easeCount(p), 1, 2, 3], last = null;
    for (var c = 0; c < counts.length; c++) {
        try {
            var curIn = p.keyInTemporalEase(k), curOut = p.keyOutTemporalEase(k), inE = [], outE = [];
            for (var d = 0; d < counts[c]; d++) {
                inE.push(easeIn ? new KeyframeEase(0, inf) : (curIn[d] || curIn[0]));
                outE.push(easeOut ? new KeyframeEase(0, inf) : (curOut[d] || curOut[0]));
            }
            p.setTemporalEaseAtKey(k, inE, outE);
            p.setInterpolationTypeAtKey(k, inType, outType);
            return;
        } catch (err) { last = err; }
    }
    throw last;
};

/* frames: [{time, value, easing?, ease_influence?}] - values set first, then easing (indices shift as keys are added). */
L.setKeys = function (p, frames, comp, easing, influence) {
    if (L.safe(function () { return p.dimensionsSeparated; })) {
        throw L.err("DIMENSIONS_SEPARATED", "'" + p.name + "' has separated dimensions.", "Animate 'X Position' / 'Y Position' instead.");
    }
    if (!p.canVaryOverTime) throw L.err("NOT_ANIMATABLE", "'" + p.name + "' can't be animated.");
    var times = [], seen = {}, merged = [], i;
    for (i = 0; i < frames.length; i++) {
        var f = frames[i];
        if (!f || !L.has(f, "time")) throw L.err("BAD_VALUE", "Keyframe #" + (i + 1) + " needs `time` and `value`.", "Example: {\"time\": 1, \"value\": [960, 540]}");
        if (!L.has(f, "value")) throw L.err("BAD_VALUE", "Keyframe #" + (i + 1) + " needs a `value`.");
        // Whole frames only: a key between two frames can't be lined up by hand in the timeline.
        var t = L.snapTime(L.toTime(f.time, comp, "keyframe time"), comp);
        var fk = "f" + L.frameOf(t, comp);
        if (seen.hasOwnProperty(fk)) merged.push("#" + (seen[fk] + 1) + " and #" + (i + 1) + " (frame " + L.frameOf(t, comp) + ")");
        seen[fk] = i;
        p.setValueAtTime(t, L.coerceValue(p, f.value, comp));
        times.push(t);
    }
    if (merged.length) L.warn("Keyframes " + merged.join(", ") + " fall on the same frame of '" + p.name + "' at " + L.round(comp.frameRate, 3) + " fps; the later value was kept. Space keys at least one frame apart.");
    for (i = 0; i < frames.length; i++) {
        L.applyEasing(p, p.nearestKeyIndex(times[i]), frames[i].easing || easing, frames[i].ease_influence || influence);
    }
};

L.register("set_keyframes", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var p = L.resolveProperty(layer, a.property);
    var frames = a.keyframes;
    if (!(frames instanceof Array) || !frames.length) throw L.err("BAD_VALUE", "Pass `keyframes`: [{time, value}, ...].");
    if (L.toBool(a.clear_existing)) for (var k = p.numKeys; k >= 1; k--) p.removeKey(k);
    L.setKeys(p, frames, comp, a.easing || "ease", a.ease_influence);
    return { layer: layer.name, property: L.propPath(p), name: p.name, numKeys: p.numKeys, keyframes: L.keyframesOf(p, 50) };
});

L.register("remove_keyframes", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var p = L.resolveProperty(layer, a.property), removed = 0, missing = [];
    if (a.times instanceof Array && a.times.length) {
        var half = comp.frameDuration / 2 + 0.0001;
        for (var i = 0; i < a.times.length; i++) {
            var t = L.toTime(a.times[i], comp);
            var idx = p.numKeys ? p.nearestKeyIndex(t) : 0;
            if (idx && Math.abs(p.keyTime(idx) - t) <= half) { p.removeKey(idx); removed++; }
            else missing.push(t);
        }
    } else {
        for (var k = p.numKeys; k >= 1; k--) { p.removeKey(k); removed++; }
    }
    if (missing.length) L.warn("No keyframe at time(s): " + missing.join(", "));
    return { layer: layer.name, property: L.propPath(p), removed: removed, remaining: p.numKeys, value: L.val(L.safe(function () { return p.value; })) };
});

L.register("set_expression", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var p = L.resolveProperty(layer, a.property);
    if (!p.canSetExpression) throw L.err("NOT_ANIMATABLE", "'" + p.name + "' can't have an expression.");
    p.expression = L.has(a, "expression") ? String(a.expression) : "";
    if (L.has(a, "enabled")) p.expressionEnabled = L.toBool(a.enabled);
    var v = L.safe(function () { return p.valueAtTime(comp.time, false); }, null);
    var err = L.safe(function () { return p.expressionError; }, "");
    var out = {
        layer: layer.name, property: L.propPath(p), expression: p.expression,
        enabled: p.expressionEnabled, valueAtCurrentTime: L.val(v),
        engine: L.safe(function () { return app.project.expressionEngine; }, null)
    };
    if (err) {
        out.expressionError = err;
        L.warn("The expression has an error: " + err + " - fix it and call set_expression again.");
    }
    return out;
});

L.mulVec = function (v, s) {
    if (!(v instanceof Array)) return v * s;
    var o = [];
    for (var i = 0; i < v.length; i++) o.push(v[i] * s);
    return o;
};

L.offsetVec = function (v, dir, dist) {
    var o = v.slice(0), d = L.norm(dir);
    if (d === "left") o[0] -= dist;
    else if (d === "right") o[0] += dist;
    else if (d === "top" || d === "up") o[1] -= dist;
    else if (d === "bottom" || d === "down") o[1] += dist;
    else throw L.err("BAD_VALUE", "Unknown direction '" + dir + "'.", "Use left, right, top or bottom.");
    return o;
};

L.QUICK_ANIMS = ["fade_in", "fade_out", "scale_in", "scale_out", "pop_in", "slide_in", "slide_out", "spin", "wiggle", "pulse", "typewriter"];

L.register("quick_animate", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var anim = L.norm(a.animation || ""), tr = layer.property("ADBE Transform Group");
    var isOut = /out$/.test(anim);
    var dur = L.has(a, "duration") ? L.toTime(a.duration, comp, "duration") : (anim === "spin" ? 1 : 0.5);
    if (anim === "typewriter" && !L.has(a, "duration")) {
        var n = String(L.textProp(layer).value.text).length;
        dur = Math.max(0.5, n * 0.06);
    }
    dur = L.snapLength(dur, comp, 1);
    var start = L.has(a, "start_time") ? L.snapTime(L.toTime(a.start_time, comp, "start_time"), comp) : L.snapTime(isOut ? layer.outPoint - dur : layer.inPoint, comp, true);
    var end = start + dur, easing = a.easing || "ease", inf = a.ease_influence, touched = [];
    var valueAt = function (p, t) { return p.numKeys ? p.valueAtTime(t, true) : p.value; };
    var keys = function (p, frames) {
        var f = [];
        for (var i = 0; i < frames.length; i++) f.push({ time: frames[i][0], value: frames[i][1] });
        L.setKeys(p, f, comp, easing, inf);
        touched.push(L.propPath(p));
    };
    var p, v, target;
    if (anim === "fadein") {
        p = tr.property("ADBE Opacity"); target = valueAt(p, end); if (target < 1) target = 100;
        keys(p, [[start, 0], [end, target]]);
    } else if (anim === "fadeout") {
        p = tr.property("ADBE Opacity"); v = valueAt(p, start); if (v < 1) v = 100;
        keys(p, [[start, v], [end, 0]]);
    } else if (anim === "scalein") {
        p = tr.property("ADBE Scale"); target = valueAt(p, end);
        keys(p, [[start, L.mulVec(target, 0)], [end, target]]);
    } else if (anim === "scaleout") {
        p = tr.property("ADBE Scale"); v = valueAt(p, start);
        keys(p, [[start, v], [end, L.mulVec(v, 0)]]);
    } else if (anim === "popin") {
        p = tr.property("ADBE Scale"); target = valueAt(p, end);
        var pop = [[start, L.mulVec(target, 0)], [L.snapTime(start + dur * 0.6, comp, true), L.mulVec(target, 1.15)], [L.snapTime(start + dur * 0.8, comp, true), L.mulVec(target, 0.95)], [end, target]];
        if (dur < 4 * comp.frameDuration) pop = [pop[0], pop[3]]; // too short for an overshoot
        keys(p, pop);
    } else if (anim === "slidein" || anim === "slideout") {
        p = tr.property("ADBE Position");
        var dir = a.direction || (anim === "slidein" ? "left" : "right");
        var horiz = L.norm(dir) === "left" || L.norm(dir) === "right";
        var dist = L.has(a, "distance") ? L.toNumber(a.distance, "distance") : (horiz ? comp.width : comp.height);
        if (anim === "slidein") { target = valueAt(p, end); keys(p, [[start, L.offsetVec(target, dir, dist)], [end, target]]); }
        else { v = valueAt(p, start); keys(p, [[start, v], [end, L.offsetVec(v, dir, dist)]]); }
    } else if (anim === "spin") {
        p = tr.property("ADBE Rotate Z"); v = valueAt(p, start);
        keys(p, [[start, v], [end, v + 360 * (L.has(a, "turns") ? L.toNumber(a.turns, "turns") : 1)]]);
    } else if (anim === "wiggle") {
        p = a.property ? L.resolveProperty(layer, a.property) : tr.property("ADBE Position");
        var freq = L.has(a, "frequency") ? L.toNumber(a.frequency, "frequency") : 2;
        var amp = L.has(a, "amount") ? L.toNumber(a.amount, "amount") : 30;
        p.expression = "wiggle(" + freq + ", " + amp + ")";
        touched.push(L.propPath(p) + " (expression)");
    } else if (anim === "pulse") {
        p = tr.property("ADBE Scale");
        var pf = L.has(a, "frequency") ? L.toNumber(a.frequency, "frequency") : 1;
        var pa = (L.has(a, "amount") ? L.toNumber(a.amount, "amount") : 10) / 100;
        p.expression = "mul(value, 1 + " + pa + " * Math.sin(2 * Math.PI * " + pf + " * time))";
        touched.push(L.propPath(p) + " (expression)");
    } else if (anim === "typewriter") {
        L.textProp(layer);
        var animators = function () { return layer.property("ADBE Text Properties").property("ADBE Text Animators"); };
        var an = animators().addProperty("ADBE Text Animator");
        var ai = an.propertyIndex;
        an.name = "Typewriter";
        animators().property(ai).property("ADBE Text Animator Properties").addProperty("ADBE Text Opacity").setValue(0);
        animators().property(ai).property("ADBE Text Selectors").addProperty("ADBE Text Selector");
        var sel = animators().property(ai).property("ADBE Text Selectors").property(1);
        L.safe(function () { sel.property("ADBE Text Range Advanced").property("ADBE Text Selector Smoothness").setValue(0); });
        easing = "linear";
        keys(animators().property(ai).property("ADBE Text Selectors").property(1).property("ADBE Text Percent Start"), [[start, 0], [end, 100]]);
    } else {
        throw L.err("BAD_VALUE", "Unknown animation '" + a.animation + "'.", "Use one of: " + L.QUICK_ANIMS.join(", "));
    }
    var trimmed = (a.trim_layer === undefined || L.toBool(a.trim_layer)) ? L.trimAfterAnim(layer, comp, anim, p, start, end) : null;
    return {
        layer: layer.name, animation: a.animation, start: L.round(start, 3), end: L.round(end, 3),
        animated: touched, trimmed: trimmed || undefined,
        layerTime: { inPoint: L.round(layer.inPoint, 3), outPoint: L.round(layer.outPoint, 3) },
        tip: "Inspect with get_layer; adjust with set_keyframes or remove_keyframes."
    };
});

/* An entrance leaves the layer invisible before it starts, an exit after it ends: trim the layer
 * there so its bar in the timeline matches what is on screen. Only when nothing else animates the
 * property outside the new keys (an expression or other keyframes could make it visible again). */
L.TRIM_IN = { fadein: 1, scalein: 1, popin: 1, slidein: 1, typewriter: 1 };
L.TRIM_OUT = { fadeout: 1, scaleout: 1, slideout: 1 };
L.trimAfterAnim = function (layer, comp, anim, p, start, end) {
    if (!p || !(L.TRIM_IN[anim] || L.TRIM_OUT[anim])) return null;
    if (L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false)) return null;
    var half = comp.frameDuration / 2;
    var offscreen = function (t) {
        if (L.safe(function () { return layer.threeDLayer; }, false)) return false;
        var b = L.safe(function () { return L.compBounds(layer, t); }, null);
        return !!b && (b.right <= 0 || b.left >= comp.width || b.bottom <= 0 || b.top >= comp.height);
    };
    if (L.TRIM_IN[anim]) {
        if (start <= layer.inPoint + half || start >= layer.outPoint - half) return null;
        if (p.numKeys && p.keyTime(1) < start - half) return null;
        if ((anim === "slidein") && !offscreen(start)) return null;
        var was = layer.inPoint;
        L.setInOut(layer, start);
        return { inPoint: L.round(layer.inPoint, 3), was: L.round(was, 3), note: "The layer was invisible before the animation starts, so it now begins there (trim_layer: false keeps it)." };
    }
    // Like Alt+] on the last key: the layer keeps that (invisible) frame and ends right after it.
    var cut = end + comp.frameDuration;
    if (cut >= layer.outPoint - half || end <= layer.inPoint + half) return null;
    if (p.numKeys && p.keyTime(p.numKeys) > end + half) return null;
    if ((anim === "slideout") && !offscreen(end)) return null;
    var wasOut = layer.outPoint;
    layer.outPoint = cut;
    return { outPoint: L.round(layer.outPoint, 3), was: L.round(wasOut, 3), note: "The layer was invisible after the animation ends, so it now ends there (trim_layer: false keeps it)." };
};
