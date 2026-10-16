/* 55_motion.jsx - motion design: text animators, editing existing keyframes, shape operators,
 * layer styles, aligning / distributing / staggering layers.
 * Match names were checked against After Effects 2026; display names may be localized. */

/* Set the property with match name `mn` found anywhere under `group`; failures become messages. */
L.setChild = function (group, mn, value, comp, label, errors) {
    try {
        var p = (group.propertyType !== PropertyType.PROPERTY && L.safe(function () { return group.property(mn); }, null)) || L.deepFind(group, mn, false)[0] || null;
        if (!p) throw L.err("PROPERTY_NOT_FOUND", "not available here");
        L.setPropValue(p, value, comp);
        return true;
    } catch (e) {
        errors.push((label || mn) + ": " + L.formatError(e).message);
        return false;
    }
};

/* "ramp up" -> 2 using a {normalized name: value} table; numbers pass through. */
L.choice = function (table, v, label) {
    if (typeof v === "number") return v;
    if (/^\d+$/.test(String(v))) return Number(v);
    var n = L.norm(v);
    if (table.hasOwnProperty(n)) return table[n];
    var keys = [];
    for (var k in table) if (table.hasOwnProperty(k)) keys.push(k);
    throw L.err("BAD_VALUE", "Unknown " + label + " '" + v + "'.", "Use one of: " + keys.join(", "));
};

L.hasKeys = function (o) {
    if (!o || typeof o !== "object") return false;
    for (var k in o) if (o.hasOwnProperty(k)) return true;
    return false;
};

/* ================================================================ text animators */

L.TEXT_ANIM_PROPS = {
    position: "ADBE Text Position 3D", anchorpoint: "ADBE Text Anchor Point 3D", anchor: "ADBE Text Anchor Point 3D",
    scale: "ADBE Text Scale 3D", rotation: "ADBE Text Rotation", xrotation: "ADBE Text Rotation X", yrotation: "ADBE Text Rotation Y",
    skew: "ADBE Text Skew", skewaxis: "ADBE Text Skew Axis", opacity: "ADBE Text Opacity",
    fillcolor: "ADBE Text Fill Color", fillopacity: "ADBE Text Fill Opacity", strokecolor: "ADBE Text Stroke Color",
    strokewidth: "ADBE Text Stroke Width", tracking: "ADBE Text Tracking Amount", linespacing: "ADBE Text Line Spacing",
    blur: "ADBE Text Blur", characteroffset: "ADBE Text Character Offset"
};
L.TEXT_BASED_ON = { characters: 1, charactersexcludingspaces: 2, words: 3, lines: 4 };
L.TEXT_SHAPES = { square: 1, rampup: 2, rampdown: 3, triangle: 4, round: 5, smooth: 6 };
L.TEXT_MODES = { add: 1, subtract: 2, intersect: 3, min: 4, max: 5, difference: 6 };

L.TEXT_PRESETS = {
    cascadein: { name: "Cascade In", properties: { opacity: 0, position: [0, 40] }, based_on: "characters", shape: "ramp_up", animate: { property: "offset", from: -100, to: 100 }, duration: 1, easing: "ease_out" },
    blurin: { name: "Blur In", properties: { opacity: 0, blur: [30, 30] }, based_on: "characters", shape: "ramp_up", animate: { property: "offset", from: -100, to: 100 }, duration: 1, easing: "ease_out" },
    wordbyword: { name: "Word by Word", properties: { opacity: 0, position: [0, 30] }, based_on: "words", shape: "square", animate: { property: "start", from: 0, to: 100 }, duration: 1.2, easing: "linear" },
    randomfade: { name: "Random Fade", properties: { opacity: 0 }, based_on: "characters", shape: "square", randomize: true, animate: { property: "start", from: 0, to: 100 }, duration: 1, easing: "linear" },
    trackingexpand: { name: "Tracking Expand", properties: { tracking: 0 }, animate: { property: "tracking", from: 0, to: 40 }, duration: 2, easing: "ease_out" },
    scaleup: { name: "Scale Up", properties: { scale: 0, opacity: 0 }, based_on: "characters", shape: "ramp_up", animate: { property: "offset", from: -100, to: 100 }, duration: 0.8, easing: "ease_out" }
};
L.TEXT_PRESET_NAMES = ["cascade_in", "blur_in", "word_by_word", "random_fade", "tracking_expand", "scale_up"];

L.register("text_animator", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    L.textProp(layer);
    var preset = null;
    if (a.preset) {
        preset = L.TEXT_PRESETS[L.norm(a.preset)];
        if (!preset) throw L.err("BAD_VALUE", "Unknown preset '" + a.preset + "'.", "Use one of: " + L.TEXT_PRESET_NAMES.join(", "));
    }
    var pick = function (k) { return L.has(a, k) ? a[k] : (preset ? preset[k] : undefined); };
    var props = L.hasKeys(a.properties) ? a.properties : (preset ? preset.properties : null);
    var anim = a.animate || (preset ? preset.animate : null);
    if (!L.hasKeys(props) && !anim) {
        throw L.err("BAD_VALUE", "Pass `properties` (what the animator changes), `animate`, or a `preset`.",
            "Examples: {preset: 'cascade_in'} or {properties: {opacity: 0, position: [0, 40]}, based_on: 'words', animate: {property: 'offset', from: -100, to: 100}}. Presets: " + L.TEXT_PRESET_NAMES.join(", "));
    }
    var animators = function () { return layer.property("ADBE Text Properties").property("ADBE Text Animators"); };
    var ai = animators().addProperty("ADBE Text Animator").propertyIndex;
    var A = function () { return animators().property(ai); };
    A().name = String(a.name || (preset ? preset.name : "Animator " + ai));
    var errors = [], set = [];
    var animProp = function (key) {
        var mn = L.TEXT_ANIM_PROPS[L.norm(key)] || (/^ADBE /.test(key) ? key : null);
        if (!mn) throw L.err("BAD_VALUE", "Unknown animator property '" + key + "'.", "Use: position, scale, rotation, opacity, fill_color, stroke_color, stroke_width, tracking, blur, skew, line_spacing, character_offset");
        // Every animator property exists but stays hidden until added; adding a visible one again is harmless.
        A().property("ADBE Text Animator Properties").addProperty(mn);
        return A().property("ADBE Text Animator Properties").property(mn);
    };
    if (props) {
        for (var k in props) {
            if (!props.hasOwnProperty(k)) continue;
            try { L.setPropValue(animProp(k), props[k], comp); set.push(k); }
            catch (e) { errors.push(k + ": " + L.formatError(e).message); }
        }
    }
    // Range selector: which characters the animator affects.
    A().property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    var S = function () { return A().property("ADBE Text Selectors").property(1); };
    var adv = function () { return S().property("ADBE Text Range Advanced"); };
    var sel = {};
    var setSel = function (label, getProp, value, table) {
        try {
            var v = table ? L.choice(table, value, label) : (typeof value === "boolean" ? (value ? 1 : 0) : value);
            L.setPropValue(getProp(), v, comp);
            sel[label] = value;
        } catch (e) { errors.push(label + ": " + L.formatError(e).message); }
    };
    if (L.has(a, "based_on") || (preset && preset.based_on)) setSel("based_on", function () { return adv().property("ADBE Text Range Type2"); }, pick("based_on"), L.TEXT_BASED_ON);
    if (L.has(a, "shape") || (preset && preset.shape)) setSel("shape", function () { return adv().property("ADBE Text Range Shape"); }, pick("shape"), L.TEXT_SHAPES);
    if (L.has(a, "mode")) setSel("mode", function () { return adv().property("ADBE Text Selector Mode"); }, a.mode, L.TEXT_MODES);
    if (L.has(a, "start")) setSel("start", function () { return S().property("ADBE Text Percent Start"); }, a.start);
    if (L.has(a, "end")) setSel("end", function () { return S().property("ADBE Text Percent End"); }, a.end);
    if (L.has(a, "offset")) setSel("offset", function () { return S().property("ADBE Text Percent Offset"); }, a.offset);
    if (L.has(a, "amount")) setSel("amount", function () { return adv().property("ADBE Text Selector Max Amount"); }, a.amount);
    if (L.has(a, "smoothness")) setSel("smoothness", function () { return adv().property("ADBE Text Selector Smoothness"); }, a.smoothness);
    if (L.has(a, "ease_high")) setSel("ease_high", function () { return adv().property("ADBE Text Levels Max Ease"); }, a.ease_high);
    if (L.has(a, "ease_low")) setSel("ease_low", function () { return adv().property("ADBE Text Levels Min Ease"); }, a.ease_low);
    if (L.has(a, "randomize") || (preset && preset.randomize)) setSel("randomize", function () { return adv().property("ADBE Text Randomize Order"); }, L.toBool(pick("randomize")));
    if (L.has(a, "seed")) setSel("seed", function () { return adv().property("ADBE Text Random Seed"); }, a.seed);

    var animated = null;
    if (anim) {
        if (!L.has(anim, "from") || !L.has(anim, "to")) throw L.err("BAD_VALUE", "`animate` needs `from` and `to`.", "Example: {property: 'offset', from: -100, to: 100}");
        var target = L.norm(anim.property || "offset"), tp;
        if (target === "offset") tp = S().property("ADBE Text Percent Offset");
        else if (target === "start") tp = S().property("ADBE Text Percent Start");
        else if (target === "end") tp = S().property("ADBE Text Percent End");
        else tp = animProp(anim.property);
        var reverse = L.toBool(a.reverse);
        var dur = L.has(a, "duration") ? L.toTime(a.duration, comp, "duration") : (L.has(anim, "duration") ? L.toTime(anim.duration, comp, "duration") : (preset ? preset.duration : 1));
        dur = L.snapLength(dur, comp, 1);
        var from = reverse ? anim.to : anim.from, to = reverse ? anim.from : anim.to;
        var st = L.has(a, "start_time") ? L.snapTime(L.toTime(a.start_time, comp, "start_time"), comp) : L.snapTime(reverse ? layer.outPoint - dur : layer.inPoint, comp, true);
        L.setKeys(tp, [{ time: st, value: from }, { time: st + dur, value: to }], comp, a.easing || anim.easing || (preset ? preset.easing : "ease"), a.ease_influence);
        animated = { property: L.propPath(tp), from: from, to: to, start: L.round(st, 3), end: L.round(st + dur, 3) };
    }
    if (errors.length) L.warn("Some settings were not applied - " + errors.join(" | "));
    return {
        layer: layer.name, animator: A().name, path: L.propPath(A()), changes: set, selector: sel, animation: animated,
        tip: "Adjust values with set_property using the paths from get_properties {path: '" + L.propPath(A()) + "'}; retime with edit_keyframes."
    };
});

/* ================================================================ editing existing keyframes */

L.keyInfo = function (p, k) {
    var o = { index: k, time: L.round(p.keyTime(k), 3), value: L.val(p.keyValue(k)),
        interpolation: L.interpName(p.keyInInterpolationType(k)) + "/" + L.interpName(p.keyOutInterpolationType(k)) };
    var ie = L.safe(function () { return p.keyInTemporalEase(k)[0]; }, null), oe = L.safe(function () { return p.keyOutTemporalEase(k)[0]; }, null);
    if (ie && oe) { o.easeIn = { speed: L.round(ie.speed, 3), influence: L.round(ie.influence, 2) }; o.easeOut = { speed: L.round(oe.speed, 3), influence: L.round(oe.influence, 2) }; }
    if (L.safe(function () { return p.keyTemporalAutoBezier(k); }, false)) o.autoBezier = true;
    if (L.safe(function () { return p.keyRoving(k); }, false)) o.roving = true;
    return o;
};

L.keySnapshot = function (p, k) {
    var s = { time: p.keyTime(k), value: p.keyValue(k), inType: p.keyInInterpolationType(k), outType: p.keyOutInterpolationType(k) };
    s.inEase = L.safe(function () { return p.keyInTemporalEase(k); }, null);
    s.outEase = L.safe(function () { return p.keyOutTemporalEase(k); }, null);
    s.cont = L.safe(function () { return p.keyTemporalContinuous(k); }, false);
    s.auto = L.safe(function () { return p.keyTemporalAutoBezier(k); }, false);
    if (p.isSpatial) {
        s.inTan = L.safe(function () { return p.keyInSpatialTangent(k); }, null);
        s.outTan = L.safe(function () { return p.keyOutSpatialTangent(k); }, null);
        s.sCont = L.safe(function () { return p.keySpatialContinuous(k); }, false);
        s.sAuto = L.safe(function () { return p.keySpatialAutoBezier(k); }, false);
        s.roving = L.safe(function () { return p.keyRoving(k); }, false);
    }
    return s;
};

/* Re-apply a snapshot to key k. swap=true mirrors it (used when reversing time). */
L.keyRestore = function (p, k, s, swap) {
    L.safe(function () { p.setInterpolationTypeAtKey(k, swap ? s.outType : s.inType, swap ? s.inType : s.outType); });
    L.safe(function () { p.setTemporalContinuousAtKey(k, s.cont); });
    if (s.auto) L.safe(function () { p.setTemporalAutoBezierAtKey(k, true); });
    else if (s.inEase && s.outEase) {
        L.safe(function () { p.setTemporalAutoBezierAtKey(k, false); });
        L.safe(function () { p.setTemporalEaseAtKey(k, swap ? s.outEase : s.inEase, swap ? s.inEase : s.outEase); });
    }
    if (p.isSpatial && s.inTan && s.outTan) {
        L.safe(function () { p.setSpatialContinuousAtKey(k, s.sCont); });
        L.safe(function () { p.setSpatialAutoBezierAtKey(k, s.sAuto); });
        if (!s.sAuto) L.safe(function () { p.setSpatialTangentsAtKey(k, swap ? s.outTan : s.inTan, swap ? s.inTan : s.outTan); });
    }
};

/* Indices of the keys an edit applies to: `indices`, `times`, the keys selected in AE, or all. */
L.pickKeys = function (p, comp, a, useSelected) {
    var idx = [], i, k, missing = [], half = comp.frameDuration / 2 + 0.0001;
    if (a.indices instanceof Array && a.indices.length) {
        for (i = 0; i < a.indices.length; i++) {
            k = Math.round(L.toNumber(a.indices[i], "indices"));
            if (k < 1 || k > p.numKeys) throw L.err("BAD_VALUE", "Keyframe index " + k + " is out of range; '" + p.name + "' has " + p.numKeys + " keyframe(s).");
            idx.push(k);
        }
    } else if (a.times instanceof Array && a.times.length) {
        for (i = 0; i < a.times.length; i++) {
            var t = L.toTime(a.times[i], comp, "times");
            k = p.numKeys ? p.nearestKeyIndex(t) : 0;
            if (k && Math.abs(p.keyTime(k) - t) <= half) idx.push(k); else missing.push(L.round(t, 3));
        }
    } else if (useSelected) {
        var sk = p.selectedKeys || [];
        for (i = 0; i < sk.length; i++) idx.push(sk[i]);
    } else {
        for (k = 1; k <= p.numKeys; k++) idx.push(k);
    }
    if (missing.length) L.warn("No keyframe on '" + p.name + "' at time(s): " + missing.join(", "));
    idx.sort(function (x, y) { return x - y; });
    var out = [];
    for (i = 0; i < idx.length; i++) if (!out.length || out[out.length - 1] !== idx[i]) out.push(idx[i]);
    return out;
};

/* Move keys to new times (on whole frames), keeping their values, interpolation, easing and spatial
 * tangents. Two keys landing on one frame is an error, unless `merge` (then the later key wins). */
L.moveKeys = function (p, comp, keys, newTimeOf, swap, merge) {
    var snaps = [], i, j, half = comp.frameDuration / 2 + 0.0001, dropped = 0;
    for (i = 0; i < keys.length; i++) snaps.push(L.keySnapshot(p, keys[i]));
    var targets = [];
    for (i = 0; i < snaps.length; i++) {
        var nt = L.snapTime(newTimeOf(snaps[i].time), comp, merge);
        for (j = 0; j < targets.length; j++) {
            if (targets[j] !== null && Math.abs(targets[j] - nt) <= half) {
                if (!merge) throw L.err("BAD_VALUE", "Two keyframes would land on the same frame (" + L.round(nt, 3) + "s).", "Use a larger duration/factor.");
                targets[j] = null; // the earlier key gives way
                dropped++;
            }
        }
        targets.push(nt);
    }
    if (dropped) {
        var keptSnaps = [], keptTargets = [];
        for (i = 0; i < snaps.length; i++) if (targets[i] !== null) { keptSnaps.push(snaps[i]); keptTargets.push(targets[i]); }
        L.warn(dropped + " keyframe(s) on '" + p.name + "' shared a frame with a later one and were removed.");
        for (i = keys.length - 1; i >= 0; i--) p.removeKey(keys[i]);
        snaps = keptSnaps;
        targets = keptTargets;
        keys = [];
    }
    for (i = keys.length - 1; i >= 0; i--) p.removeKey(keys[i]); // (already removed when keys were merged)
    var replaced = 0;
    for (i = 0; i < snaps.length; i++) {
        var hit = p.numKeys ? p.nearestKeyIndex(targets[i]) : 0;
        if (hit && Math.abs(p.keyTime(hit) - targets[i]) <= half) replaced++;
        p.setValueAtTime(targets[i], snaps[i].value);
    }
    var out = [];
    for (i = 0; i < snaps.length; i++) {
        var k = p.nearestKeyIndex(targets[i]);
        L.keyRestore(p, k, snaps[i], swap);
        out.push(targets[i]);
    }
    for (i = 0; i < snaps.length; i++) if (snaps[i].roving) L.safe(function () { p.setRovingAtKey(p.nearestKeyIndex(targets[i]), true); });
    if (replaced) L.warn(replaced + " keyframe(s) on '" + p.name + "' were replaced by moved keyframes at the same time.");
    return out;
};

/* CSS-style cubic-bezier [x1, y1, x2, y2] -> temporal ease on the segment k -> k+1. */
L.applyBezier = function (p, k, cb) {
    var KIT = KeyframeInterpolationType;
    if (!p.isInterpolationTypeValid(KIT.BEZIER)) return false;
    var x1 = Math.max(0.001, Math.min(1, cb[0])), y1 = cb[1], x2 = Math.max(0, Math.min(0.999, cb[2])), y2 = cb[3];
    var t0 = p.keyTime(k), t1 = p.keyTime(k + 1), T = t1 - t0;
    var v0 = p.keyValue(k), v1 = p.keyValue(k + 1), n = L.easeCount(p), deltas = [], i;
    var T_ = PropertyValueType, vt = p.propertyValueType;
    if (vt === T_.OneD) deltas.push(v1 - v0);
    else if (p.isSpatial) {
        var s = 0;
        for (i = 0; i < v0.length; i++) s += (v1[i] - v0[i]) * (v1[i] - v0[i]);
        deltas.push(Math.sqrt(s));
    } else if (v0 instanceof Array && n > 1) { for (i = 0; i < n; i++) deltas.push(v1[i] - v0[i]); }
    else deltas.push(0);
    var outE = [], inE = [];
    for (i = 0; i < n; i++) {
        var D = deltas[Math.min(i, deltas.length - 1)];
        outE.push(new KeyframeEase((y1 / x1) * D / T, Math.max(0.1, Math.min(100, x1 * 100))));
        inE.push(new KeyframeEase(((1 - y2) / (1 - x2)) * D / T, Math.max(0.1, Math.min(100, (1 - x2) * 100))));
    }
    L.safe(function () { p.setTemporalAutoBezierAtKey(k, false); p.setTemporalAutoBezierAtKey(k + 1, false); });
    L.safe(function () { p.setTemporalContinuousAtKey(k, false); p.setTemporalContinuousAtKey(k + 1, false); });
    p.setInterpolationTypeAtKey(k, p.keyInInterpolationType(k), KIT.BEZIER);
    p.setInterpolationTypeAtKey(k + 1, KIT.BEZIER, p.keyOutInterpolationType(k + 1));
    p.setTemporalEaseAtKey(k, p.keyInTemporalEase(k), outE);
    p.setTemporalEaseAtKey(k + 1, inE, p.keyOutTemporalEase(k + 1));
    return true;
};

L.EASE_PRESETS = {
    easeinsine: [0.12, 0, 0.39, 0], easeoutsine: [0.61, 1, 0.88, 1], easeinoutsine: [0.37, 0, 0.63, 1],
    easeincubic: [0.32, 0, 0.67, 0], easeoutcubic: [0.33, 1, 0.68, 1], easeinoutcubic: [0.65, 0, 0.35, 1],
    easeinquint: [0.64, 0, 0.78, 0], easeoutquint: [0.22, 1, 0.36, 1], easeinoutquint: [0.83, 0, 0.17, 1],
    easeinexpo: [0.7, 0, 0.84, 0], easeoutexpo: [0.16, 1, 0.3, 1], easeinoutexpo: [0.87, 0, 0.13, 1],
    easeinback: [0.36, 0, 0.66, -0.56], easeoutback: [0.34, 1.56, 0.64, 1], easeinoutback: [0.68, -0.6, 0.32, 1.6]
};

L.register("edit_keyframes", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), targets = [], i, j;
    if (L.has(a, "property")) {
        var layer = L.findLayer(comp, a.layer);
        targets.push({ layer: layer, prop: L.resolveProperty(layer, a.property), useSelected: L.toBool(a.selected_keys) });
    } else {
        var sp = comp.selectedProperties;
        for (i = 0; i < sp.length; i++) {
            if (sp[i].propertyType === PropertyType.PROPERTY && sp[i].numKeys && sp[i].selectedKeys && sp[i].selectedKeys.length) {
                targets.push({ layer: sp[i].propertyGroup(sp[i].propertyDepth), prop: sp[i], useSelected: true });
            }
        }
        if (!targets.length) throw L.err("PROPERTY_REQUIRED", "Pass `layer` and `property`, or select keyframes in After Effects first.", "get_selection shows what is selected.");
    }
    var bezier = null;
    if (L.has(a, "bezier")) {
        bezier = (typeof a.bezier === "string" && L.EASE_PRESETS[L.norm(a.bezier)]) ? L.EASE_PRESETS[L.norm(a.bezier)] : L.toVector(a.bezier, "bezier", 4, 4);
    }
    var snapOnly = L.toBool(a.snap_to_frames);
    var timeOps = (L.has(a, "shift") ? 1 : 0) + (L.has(a, "scale") || L.has(a, "duration") ? 1 : 0) + (L.toBool(a.reverse) ? 1 : 0) + (snapOnly ? 1 : 0);
    if (timeOps > 1) throw L.err("BAD_VALUE", "Use only one of shift, scale/duration, reverse or snap_to_frames per call (the others snap to frames anyway).");
    var doing = timeOps || bezier || L.has(a, "easing") || L.has(a, "interpolation") || L.has(a, "ease_in") || L.has(a, "ease_out") || L.has(a, "roving");
    if (!doing) throw L.err("NOTHING_TO_DO", "Nothing to change.", "Pass easing, bezier, interpolation, ease_in/ease_out, roving, shift, scale/duration, reverse or snap_to_frames.");
    var KIT = KeyframeInterpolationType, results = [], snappedTotal = 0;
    for (var ti = 0; ti < targets.length; ti++) {
        var p = targets[ti].prop;
        if (!p.numKeys) throw L.err("NO_KEYFRAMES", "'" + p.name + "' has no keyframes.", "Add some with set_keyframes.");
        var keys = L.pickKeys(p, comp, a, targets[ti].useSelected);
        if (!keys.length) continue;
        var times = [];
        for (i = 0; i < keys.length; i++) times.push(p.keyTime(keys[i]));
        // 1. timing
        if (timeOps) {
            var first = times[0], last = times[times.length - 1];
            if (snapOnly) {
                var off = [];
                for (i = 0; i < keys.length; i++) if (!L.onFrame(times[i], comp)) off.push(keys[i]);
                snappedTotal += off.length;
                if (off.length) L.moveKeys(p, comp, off, function (t) { return t; }, false, true);
                var was = times;
                times = [];
                for (i = 0; i < was.length; i++) {
                    var nt = L.snapTime(was[i], comp, true);
                    if (!times.length || Math.abs(times[times.length - 1] - nt) > comp.frameDuration / 2) times.push(nt);
                }
            } else if (L.has(a, "shift")) {
                var dt = L.toTime(a.shift, comp, "shift");
                times = L.moveKeys(p, comp, keys, function (t) { return t + dt; }, false);
            } else if (L.toBool(a.reverse)) {
                if (keys.length < 2) throw L.err("BAD_VALUE", "Reversing needs at least 2 keyframes.");
                times = L.moveKeys(p, comp, keys, function (t) { return first + last - t; }, true);
            } else {
                var anchor = L.has(a, "anchor_time") ? L.toTime(a.anchor_time, comp, "anchor_time") : first;
                var factor;
                if (L.has(a, "duration")) {
                    if (last - first <= 0) throw L.err("BAD_VALUE", "duration needs at least 2 keyframes at different times.");
                    factor = L.toTime(a.duration, comp, "duration") / (last - first);
                } else factor = L.toNumber(a.scale, "scale");
                if (!(factor > 0)) throw L.err("BAD_VALUE", "The timing factor must be positive.");
                times = L.moveKeys(p, comp, keys, function (t) { return anchor + (t - anchor) * factor; }, false);
            }
            keys = [];
            for (i = 0; i < times.length; i++) keys.push(p.nearestKeyIndex(times[i]));
            keys.sort(function (x, y) { return x - y; });
        }
        // 2. interpolation type
        if (L.has(a, "interpolation")) {
            var it = L.norm(a.interpolation);
            for (i = 0; i < keys.length; i++) {
                var k = keys[i];
                if (it === "linear" || it === "hold" || it === "bezier") {
                    var kt = KIT[it.toUpperCase()];
                    if (p.isInterpolationTypeValid(kt)) p.setInterpolationTypeAtKey(k, kt, kt);
                    if (it === "bezier") L.safe(function () { p.setTemporalAutoBezierAtKey(k, false); });
                } else if (it === "autobezier" || it === "auto") {
                    if (p.isInterpolationTypeValid(KIT.BEZIER)) { p.setInterpolationTypeAtKey(k, KIT.BEZIER, KIT.BEZIER); L.safe(function () { p.setTemporalAutoBezierAtKey(k, true); }); }
                } else if (it === "continuous") {
                    if (p.isInterpolationTypeValid(KIT.BEZIER)) { p.setInterpolationTypeAtKey(k, KIT.BEZIER, KIT.BEZIER); L.safe(function () { p.setTemporalContinuousAtKey(k, true); }); }
                } else throw L.err("BAD_VALUE", "Unknown interpolation '" + a.interpolation + "'.", "Use linear, bezier, hold, auto_bezier or continuous.");
            }
        }
        // 3. named easing
        if (L.has(a, "easing")) for (i = 0; i < keys.length; i++) L.applyEasing(p, keys[i], a.easing, a.ease_influence);
        // 4. explicit ease handles
        var handle = function (spec, label) {
            if (!spec || typeof spec !== "object") throw L.err("BAD_VALUE", label + " needs {speed, influence}.");
            var n = L.easeCount(p), arr = [];
            for (j = 0; j < n; j++) arr.push(new KeyframeEase(L.has(spec, "speed") ? L.toNumber(spec.speed, label + ".speed") : 0, Math.max(0.1, Math.min(100, L.has(spec, "influence") ? L.toNumber(spec.influence, label + ".influence") : 33.33))));
            return arr;
        };
        if (L.has(a, "ease_in") || L.has(a, "ease_out")) {
            var inA = L.has(a, "ease_in") ? handle(a.ease_in, "ease_in") : null, outA = L.has(a, "ease_out") ? handle(a.ease_out, "ease_out") : null;
            for (i = 0; i < keys.length; i++) {
                var kk = keys[i];
                if (!p.isInterpolationTypeValid(KIT.BEZIER)) break;
                L.safe(function () { p.setTemporalAutoBezierAtKey(kk, false); });
                p.setInterpolationTypeAtKey(kk, inA ? KIT.BEZIER : p.keyInInterpolationType(kk), outA ? KIT.BEZIER : p.keyOutInterpolationType(kk));
                p.setTemporalEaseAtKey(kk, inA || p.keyInTemporalEase(kk), outA || p.keyOutTemporalEase(kk));
            }
        }
        // 5. cubic-bezier curve on each segment starting at a chosen key
        if (bezier) {
            var segs = 0;
            // Each segment between two chosen keys (a single chosen key: its outgoing segment).
            for (i = 0; i < keys.length; i++) {
                if (keys[i] < p.numKeys && (keys.length === 1 || L.indexOf(keys, keys[i] + 1) >= 0)) {
                    if (L.applyBezier(p, keys[i], bezier)) segs++;
                }
            }
            if (!segs) L.warn("bezier needs at least two consecutive keyframes on '" + p.name + "' (and a property that supports bezier interpolation).");
        }
        // 6. roving (spatial properties, not the first or last key)
        if (L.has(a, "roving")) {
            if (!p.isSpatial) L.warn("'" + p.name + "' is not spatial; roving ignored.");
            else for (i = 0; i < keys.length; i++) if (keys[i] > 1 && keys[i] < p.numKeys) L.safe(function () { p.setRovingAtKey(keys[i], L.toBool(a.roving)); });
        }
        var info = [];
        for (i = 0; i < keys.length && i < 40; i++) info.push(L.keyInfo(p, keys[i]));
        results.push({ layer: targets[ti].layer.name, property: L.propPath(p), numKeys: p.numKeys, edited: info });
    }
    if (!results.length) throw L.err("NO_KEYFRAMES", "No matching keyframes to edit.");
    var res = { results: results };
    if (snapOnly) res.snappedToFrames = snappedTotal;
    return res;
});

/* ================================================================ shape operators */

L.SHAPE_OPS = {
    repeater: "ADBE Vector Filter - Repeater", offsetpaths: "ADBE Vector Filter - Offset", offset: "ADBE Vector Filter - Offset",
    roundcorners: "ADBE Vector Filter - RC", wigglepaths: "ADBE Vector Filter - Roughen", zigzag: "ADBE Vector Filter - Zigzag",
    twist: "ADBE Vector Filter - Twist", puckerbloat: "ADBE Vector Filter - PB", puckerandbloat: "ADBE Vector Filter - PB",
    mergepaths: "ADBE Vector Filter - Merge", trimpaths: "ADBE Vector Filter - Trim", wiggletransform: "ADBE Vector Filter - Wiggler",
    fill: "ADBE Vector Graphic - Fill", stroke: "ADBE Vector Graphic - Stroke",
    gradientfill: "ADBE Vector Graphic - G-Fill", gradientstroke: "ADBE Vector Graphic - G-Stroke"
};
L.SHAPE_OP_NAMES = "repeater, offset_paths, round_corners, wiggle_paths, zig_zag, twist, pucker_bloat, merge_paths, trim_paths, wiggle_transform, fill, stroke, gradient_fill, gradient_stroke";

/* Friendly option -> parameter match name, per operator. */
L.SHAPE_OP_PARAMS = {
    "ADBE Vector Filter - Repeater": { copies: "ADBE Vector Repeater Copies", offset: "ADBE Vector Repeater Offset", composite: "ADBE Vector Repeater Order",
        anchorpoint: "ADBE Vector Repeater Anchor", position: "ADBE Vector Repeater Position", scale: "ADBE Vector Repeater Scale",
        rotation: "ADBE Vector Repeater Rotation", startopacity: "ADBE Vector Repeater Opacity 1", endopacity: "ADBE Vector Repeater Opacity 2" },
    "ADBE Vector Filter - Offset": { amount: "ADBE Vector Offset Amount", linejoin: "ADBE Vector Offset Line Join", miterlimit: "ADBE Vector Offset Miter Limit",
        copies: "ADBE Vector Offset Copies", copyoffset: "ADBE Vector Offset Copy Offset" },
    "ADBE Vector Filter - RC": { radius: "ADBE Vector RoundCorner Radius" },
    "ADBE Vector Filter - Roughen": { size: "ADBE Vector Roughen Size", detail: "ADBE Vector Roughen Detail", points: "ADBE Vector Roughen Points",
        wigglespersecond: "ADBE Vector Temporal Freq", frequency: "ADBE Vector Temporal Freq", correlation: "ADBE Vector Correlation", seed: "ADBE Vector Random Seed" },
    "ADBE Vector Filter - Zigzag": { size: "ADBE Vector Zigzag Size", ridges: "ADBE Vector Zigzag Detail", ridgespersegment: "ADBE Vector Zigzag Detail", points: "ADBE Vector Zigzag Points" },
    "ADBE Vector Filter - Twist": { angle: "ADBE Vector Twist Angle", center: "ADBE Vector Twist Center" },
    "ADBE Vector Filter - PB": { amount: "ADBE Vector PuckerBloat Amount" },
    "ADBE Vector Filter - Merge": { mode: "ADBE Vector Merge Type" },
    "ADBE Vector Filter - Trim": { start: "ADBE Vector Trim Start", end: "ADBE Vector Trim End", offset: "ADBE Vector Trim Offset", trimmultiple: "ADBE Vector Trim Type", trimmultipleshapes: "ADBE Vector Trim Type" },
    "ADBE Vector Filter - Wiggler": { wigglespersecond: "ADBE Vector Xform Temporal Freq", frequency: "ADBE Vector Xform Temporal Freq", correlation: "ADBE Vector Correlation",
        seed: "ADBE Vector Random Seed", anchorpoint: "ADBE Vector Wiggler Anchor", position: "ADBE Vector Wiggler Position", scale: "ADBE Vector Wiggler Scale", rotation: "ADBE Vector Wiggler Rotation" },
    "ADBE Vector Graphic - Fill": { color: "ADBE Vector Fill Color", opacity: "ADBE Vector Fill Opacity" },
    "ADBE Vector Graphic - Stroke": { color: "ADBE Vector Stroke Color", width: "ADBE Vector Stroke Width", opacity: "ADBE Vector Stroke Opacity",
        linecap: "ADBE Vector Stroke Line Cap", linejoin: "ADBE Vector Stroke Line Join" },
    "ADBE Vector Graphic - G-Fill": { gradienttype: "ADBE Vector Grad Type", type: "ADBE Vector Grad Type", startpoint: "ADBE Vector Grad Start Pt", endpoint: "ADBE Vector Grad End Pt", opacity: "ADBE Vector Fill Opacity" },
    "ADBE Vector Graphic - G-Stroke": { gradienttype: "ADBE Vector Grad Type", type: "ADBE Vector Grad Type", startpoint: "ADBE Vector Grad Start Pt", endpoint: "ADBE Vector Grad End Pt",
        width: "ADBE Vector Stroke Width", opacity: "ADBE Vector Stroke Opacity", linecap: "ADBE Vector Stroke Line Cap", linejoin: "ADBE Vector Stroke Line Join" }
};

/* Dropdown options by friendly option name. */
L.SHAPE_OP_ENUMS = {
    points: { corner: 1, smooth: 2 },
    mode: { merge: 1, add: 2, subtract: 3, intersect: 4, exclude: 5, excludeintersections: 5 },
    trimmultiple: { simultaneously: 1, individually: 2 }, trimmultipleshapes: { simultaneously: 1, individually: 2 },
    gradienttype: { linear: 1, radial: 2 }, type: { linear: 1, radial: 2 },
    linejoin: { miter: 1, round: 2, bevel: 3 }, linecap: { butt: 1, round: 2, projecting: 3, square: 3 },
    composite: { below: 1, above: 2 }
};

L.shapeContainer = function (layer, ref) {
    if (!(layer instanceof ShapeLayer)) throw L.err("NOT_SHAPE_LAYER", "Layer '" + layer.name + "' is a " + L.layerType(layer) + " layer, not a shape layer.", "Create one with add_shape_layer.");
    if (ref === undefined || ref === null || ref === "") return function () { return layer.property("ADBE Root Vectors Group"); };
    var g = L.resolveProperty(layer, ref, true);
    var path = L.propPath(g);
    if (g.matchName === "ADBE Vector Group") path += "/ADBE Vectors Group";
    else if (g.matchName !== "ADBE Vectors Group" && g.matchName !== "ADBE Root Vectors Group") {
        throw L.err("BAD_VALUE", "'" + ref + "' is not a shape group.", "Groups on this layer: " + L.childSummary(layer.property("ADBE Root Vectors Group")).join(", "));
    }
    return function () { return L.resolveProperty(layer, path, true); };
};

L.register("edit_shape", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var cont = L.shapeContainer(layer, a.group), added = [], errors = [], removed = null, i;
    if (L.has(a, "remove")) {
        var victim = L.findChild(cont(), a.remove) || (typeof a.remove === "number" ? cont().property(a.remove) : null);
        if (!victim) throw L.err("PROPERTY_NOT_FOUND", "No '" + a.remove + "' in " + (a.group || "Contents") + ".", "Contents: " + L.childSummary(cont()).join(", "));
        removed = victim.name;
        victim.remove();
    }
    if (L.has(a, "add_group")) {
        var spec = a.add_group, grp = L.buildShapeGroup(layer, spec);
        added.push({ type: "group", name: grp.name, path: L.propPath(grp) });
    }
    var ops = a.add instanceof Array ? a.add : (a.add ? [a.add] : []);
    for (i = 0; i < ops.length; i++) {
        var op = typeof ops[i] === "string" ? { type: ops[i] } : ops[i];
        var mn = L.SHAPE_OPS[L.norm(op.type || "")];
        if (!mn) throw L.err("BAD_VALUE", "Unknown shape operator '" + op.type + "'.", "Use: " + L.SHAPE_OP_NAMES);
        if (!cont().canAddProperty(mn)) throw L.err("BAD_VALUE", "Can't add '" + op.type + "' here.");
        var idx = cont().addProperty(mn).propertyIndex;
        var O = function () { return cont().property(idx); };
        if (op.name) O().name = String(op.name);
        var table = L.SHAPE_OP_PARAMS[mn], errs = [];
        for (var key in op) {
            if (!op.hasOwnProperty(key) || key === "type" || key === "name") continue;
            var nk = L.norm(key);
            if (nk === "colors") { errs.push("colors: gradient colors can't be set from scripts; edit them in the Gradient Editor (or use a Fill plus the Gradient Ramp effect)"); continue; }
            var pmn = table[nk];
            if (!pmn) { errs.push(key + ": not an option of " + op.type + " (options: " + L.keysOf(table).join(", ") + ")"); continue; }
            var v = op[key];
            if (L.SHAPE_OP_ENUMS[nk] && typeof v === "string") {
                try { v = L.choice(L.SHAPE_OP_ENUMS[nk], v, key); } catch (e) { errs.push(key + ": " + L.formatError(e).message); continue; }
            }
            if (nk === "copies" || nk === "seed") v = Math.round(L.toNumber(v, key));
            L.setChild(O(), pmn, v, comp, key, errs);
        }
        if (mn === "ADBE Vector Graphic - G-Fill" || mn === "ADBE Vector Graphic - G-Stroke") L.warn("Gradient colors can't be set from scripts (After Effects limitation); the gradient uses its default colors. Edit them in the Gradient Editor.");
        for (var x = 0; x < errs.length; x++) errors.push(op.type + " - " + errs[x]);
        added.push({ type: op.type, name: O().name, path: L.propPath(O()) });
    }
    if (!added.length && removed === null) throw L.err("NOTHING_TO_DO", "Pass `add` (operators), `add_group` (a shape) or `remove`.", "Operators: " + L.SHAPE_OP_NAMES);
    if (errors.length) L.warn("Some options were not applied - " + errors.join(" | "));
    var contents = [];
    for (i = 1; i <= cont().numProperties; i++) contents.push({ index: i, name: cont().property(i).name, matchName: cont().property(i).matchName, path: L.propPath(cont().property(i)) });
    return { layer: layer.name, added: added, removed: removed, contents: contents,
        note: "Operators affect the shapes above them in the same group; order matters (later = applied after). Tweak parameters with set_property using these paths." };
});

L.keysOf = function (o) {
    var out = [];
    for (var k in o) if (o.hasOwnProperty(k)) out.push(k);
    return out;
};

/* ================================================================ layer styles */

/* Layer > Layer Styles menu command ids (stable across languages; names are localized). */
L.LAYER_STYLES = {
    dropshadow: { id: 9000, prefix: "dropShadow" }, innershadow: { id: 9001, prefix: "innerShadow" },
    outerglow: { id: 9002, prefix: "outerGlow" }, innerglow: { id: 9003, prefix: "innerGlow" },
    bevelemboss: { id: 9004, prefix: "bevelEmboss" }, bevelandemboss: { id: 9004, prefix: "bevelEmboss" }, bevel: { id: 9004, prefix: "bevelEmboss" },
    satin: { id: 9005, prefix: "chromeFX" }, coloroverlay: { id: 9006, prefix: "solidFill" },
    gradientoverlay: { id: 9007, prefix: "gradientFill" }, stroke: { id: 9008, prefix: "frameFX" }
};
L.LAYER_STYLE_NAMES = "drop_shadow, inner_shadow, outer_glow, inner_glow, bevel_emboss, satin, color_overlay, gradient_overlay, stroke";
/* Friendly option -> candidate suffixes after "<prefix>/" (first that exists wins). */
L.STYLE_PARAMS = {
    color: ["color"], opacity: ["opacity"], size: ["size", "blur"], distance: ["distance"], angle: ["localLightingAngle", "angle"],
    spread: ["chokeMatte"], choke: ["chokeMatte"], noise: ["noise"], depth: ["strengthRatio"], softness: ["softness"],
    altitude: ["localLightingAltitude"], highlightcolor: ["highlightColor"], highlightopacity: ["highlightOpacity"],
    shadowcolor: ["shadowColor"], shadowopacity: ["shadowOpacity"], scale: ["scale"], position: ["style"], invert: ["invert"], reverse: ["reverse"]
};
L.STYLE_ENUMS = { position: { outside: 1, inside: 2, center: 3 } };

L.register("layer_styles", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), layer = L.findLayer(comp, a.layer);
    var group = function () { return layer.property("ADBE Layer Styles"); };
    if (!L.safe(function () { return group(); }, null)) throw L.err("UNSUPPORTED", "Layer '" + layer.name + "' (" + L.layerType(layer) + ") can't have layer styles.");
    var list = a.styles instanceof Array ? a.styles : (a.styles ? [a.styles] : []);
    if (!list.length) throw L.err("BAD_VALUE", "Pass `styles`, e.g. [{type: 'drop_shadow', opacity: 50, distance: 8, size: 20}].", "Types: " + L.LAYER_STYLE_NAMES);
    var errors = [], out = [], i, k;
    var prevSel = comp.selectedLayers, selected = false;
    for (i = 0; i < list.length; i++) {
        var spec = typeof list[i] === "string" ? { type: list[i] } : list[i];
        var def = L.LAYER_STYLES[L.norm(spec.type || spec.style || "")];
        if (!def) throw L.err("BAD_VALUE", "Unknown layer style '" + (spec.type || spec.style) + "'.", "Use: " + L.LAYER_STYLE_NAMES);
        var G = function () { return group().property(def.prefix + "/enabled"); };
        var want = !L.has(spec, "enabled") || L.toBool(spec.enabled);
        var on = L.safe(function () { return G().enabled; }, false);
        if (want && !on) {
            if (!selected) {
                // Layer menu commands act on the selected layers of the focused composition.
                var viewer = L.openInViewer(comp);
                if (viewer) L.safe(function () { viewer.setActive(); });
                for (k = 1; k <= comp.numLayers; k++) if (comp.layer(k).selected) comp.layer(k).selected = false;
                layer.selected = true;
                selected = true;
            }
            app.executeCommand(def.id);
            if (!L.safe(function () { return G().enabled; }, false)) {
                var act = L.safe(function () { return app.project.activeItem.name; }, null), sel = comp.selectedLayers.length;
                throw L.err("UNSUPPORTED", "After Effects did not add the '" + spec.type + "' style (active item: " + act + ", selected layers: " + sel + ", locked: " + layer.locked + ").",
                    "Click into the composition's timeline in After Effects and retry, or select the layer and use Layer > Layer Styles.");
            }
        } else if (!want && on) {
            try { G().enabled = false; } catch (e0) { errors.push(spec.type + ": can't be turned off from scripts (" + L.formatError(e0).message + ")"); }
        }
        if (want) {
            for (var key in spec) {
                if (!spec.hasOwnProperty(key) || key === "type" || key === "style" || key === "enabled" || key === "properties") continue;
                var nk = L.norm(key), cands = L.STYLE_PARAMS[nk], p = null;
                if (!cands) { errors.push(spec.type + " - " + key + ": unknown option (" + L.keysOf(L.STYLE_PARAMS).join(", ") + ")"); continue; }
                for (k = 0; k < cands.length && !p; k++) p = L.safe(function () { return G().property(def.prefix + "/" + cands[k]); }, null);
                if (!p) { errors.push(spec.type + " - " + key + ": not available for this style"); continue; }
                var v = spec[key];
                if (L.STYLE_ENUMS[nk] && typeof v === "string") { try { v = L.choice(L.STYLE_ENUMS[nk], v, key); } catch (e1) { errors.push(key + ": " + L.formatError(e1).message); continue; } }
                if (nk === "angle") L.safe(function () { G().property(def.prefix + "/useGlobalAngle").setValue(0); });
                try { L.setPropValue(p, v, comp); } catch (e2) { errors.push(spec.type + " - " + key + ": " + L.formatError(e2).message); }
            }
            if (spec.properties && typeof spec.properties === "object") {
                for (var raw in spec.properties) {
                    if (!spec.properties.hasOwnProperty(raw)) continue;
                    var rp = L.safe(function () { return G().property(raw.indexOf("/") > 0 ? raw : def.prefix + "/" + raw); }, null) || L.findChild(G(), raw);
                    if (!rp) { errors.push(spec.type + " - " + raw + ": no such parameter"); continue; }
                    try { L.setPropValue(rp, spec.properties[raw], comp); } catch (e3) { errors.push(spec.type + " - " + raw + ": " + L.formatError(e3).message); }
                }
            }
        }
        var params = {};
        if (want) {
            for (k = 1; k <= G().numProperties; k++) {
                var q = G().property(k);
                if (q.propertyType !== PropertyType.PROPERTY || q.propertyValueType === PropertyValueType.NO_VALUE) continue;
                params[q.matchName.replace(def.prefix + "/", "")] = L.val(L.safe(function () { return q.value; }, null));
            }
        }
        out.push({ type: spec.type, enabled: want, path: L.propPath(G()), params: want ? params : undefined });
    }
    if (selected) {
        layer.selected = false;
        for (k = 0; k < prevSel.length; k++) L.safe(function () { prevSel[k].selected = true; });
    }
    if (errors.length) L.warn("Some options were not applied - " + errors.join(" | "));
    return { layer: layer.name, styles: out, note: "Gradient colors and blend-mode menus use After Effects' internal values; pass them via `properties` with the param names listed in `params`." };
});

/* ================================================================ arranging layers */

L.valueAt = function (p, t) {
    var dynamic = p.numKeys > 0 || L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false);
    return dynamic ? p.valueAtTime(t, false) : p.value;
};

/* 2D affine layer -> comp matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. */
L.layerMatrix = function (layer, t) {
    var tr = layer.property("ADBE Transform Group"), pp = tr.property("ADBE Position"), pos;
    if (L.safe(function () { return pp.dimensionsSeparated; }, false)) pos = [L.valueAt(tr.property("ADBE Position_0"), t), L.valueAt(tr.property("ADBE Position_1"), t)];
    else pos = L.valueAt(pp, t);
    var ap = L.valueAt(tr.property("ADBE Anchor Point"), t), sc = L.valueAt(tr.property("ADBE Scale"), t);
    var rz = tr.property("ADBE Rotate Z"), rot = (rz ? L.valueAt(rz, t) : 0) * Math.PI / 180;
    var sx = sc[0] / 100, sy = sc[1] / 100, cs = Math.cos(rot), sn = Math.sin(rot);
    var m = [cs * sx, sn * sx, -sn * sy, cs * sy, 0, 0];
    m[4] = pos[0] - (m[0] * ap[0] + m[2] * ap[1]);
    m[5] = pos[1] - (m[1] * ap[0] + m[3] * ap[1]);
    return layer.parent ? L.matMul(L.layerMatrix(layer.parent, t), m) : m;
};

L.matMul = function (p, q) {
    return [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
        p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
};

/* Axis-aligned bounds of the layer's content in comp pixels. */
L.compBounds = function (layer, t) {
    if (layer instanceof CameraLayer || layer instanceof LightLayer) throw L.err("BAD_VALUE", "'" + layer.name + "' is a " + L.layerType(layer) + " and has no bounds.");
    var r = layer.sourceRectAtTime(t, false), m = L.layerMatrix(layer, t);
    var pts = [[r.left, r.top], [r.left + r.width, r.top], [r.left, r.top + r.height], [r.left + r.width, r.top + r.height]];
    var b = { left: 1e9, top: 1e9, right: -1e9, bottom: -1e9 };
    for (var i = 0; i < 4; i++) {
        var x = m[0] * pts[i][0] + m[2] * pts[i][1] + m[4], y = m[1] * pts[i][0] + m[3] * pts[i][1] + m[5];
        if (x < b.left) b.left = x; if (x > b.right) b.right = x;
        if (y < b.top) b.top = y; if (y > b.bottom) b.bottom = y;
    }
    b.width = b.right - b.left; b.height = b.bottom - b.top;
    b.cx = b.left + b.width / 2; b.cy = b.top + b.height / 2;
    return b;
};

L.roundBounds = function (b) {
    return { left: L.round(b.left, 1), top: L.round(b.top, 1), width: L.round(b.width, 1), height: L.round(b.height, 1) };
};

/* Move a layer by (dx, dy) comp pixels. Keyframed positions are offset as a whole. */
L.moveLayer = function (layer, dx, dy, t, notes) {
    var d = [dx, dy];
    if (layer.parent) {
        var pm = L.layerMatrix(layer.parent, t), det = pm[0] * pm[3] - pm[1] * pm[2];
        if (Math.abs(det) > 1e-9) d = [(pm[3] * dx - pm[2] * dy) / det, (-pm[1] * dx + pm[0] * dy) / det];
    }
    if (Math.abs(d[0]) < 1e-6 && Math.abs(d[1]) < 1e-6) return;
    var tr = layer.property("ADBE Transform Group"), pp = tr.property("ADBE Position");
    var parts = L.safe(function () { return pp.dimensionsSeparated; }, false)
        ? [[tr.property("ADBE Position_0"), d[0]], [tr.property("ADBE Position_1"), d[1]]]
        : [[pp, d]];
    for (var i = 0; i < parts.length; i++) {
        var p = parts[i][0], delta = parts[i][1];
        var add = function (v) {
            if (!(v instanceof Array)) return v + delta;
            var o = v.slice(0);
            o[0] += delta[0]; o[1] += delta[1];
            return o;
        };
        if (L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false)) { notes.push("'" + layer.name + "' position has an expression; not moved."); continue; }
        if (p.numKeys) {
            for (var k = 1; k <= p.numKeys; k++) p.setValueAtKey(k, add(p.keyValue(k)));
            notes.push("'" + layer.name + "': all " + p.numKeys + " position keyframes were offset.");
        } else p.setValue(add(p.value));
    }
};

L.register("arrange_layers", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), op = L.norm(a.operation || ""), layers = L.findLayers(comp, a.layers), i, notes = [];
    var t = L.has(a, "time") ? L.toTime(a.time, comp, "time") : comp.time;
    for (i = 0; i < layers.length; i++) {
        if (L.safe(function () { return layers[i].threeDLayer; }, false)) notes.push("'" + layers[i].name + "' is 3D; bounds ignore depth and the camera.");
    }
    var union = function () {
        var u = null;
        for (var j = 0; j < layers.length; j++) {
            var b = L.compBounds(layers[j], t);
            if (!u) u = { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
            else { u.left = Math.min(u.left, b.left); u.top = Math.min(u.top, b.top); u.right = Math.max(u.right, b.right); u.bottom = Math.max(u.bottom, b.bottom); }
        }
        return u;
    };
    var margin = L.has(a, "margin") ? L.toNumber(a.margin, "margin") : 0;
    if (op === "align" || op === "center") {
        var how = op === "center" ? ["center"] : (a.align instanceof Array ? a.align : String(a.align || "").split(/[\s,+]+/));
        if (!how.length || how[0] === "") throw L.err("BAD_VALUE", "Pass `align`: left, right, top, bottom, h_center, v_center or center (several allowed, e.g. ['left', 'top']).");
        var to = L.norm(a.to || (layers.length > 1 && op === "align" ? "selection" : "comp"));
        var box = to === "comp" ? { left: margin, top: margin, right: comp.width - margin, bottom: comp.height - margin } : union();
        for (i = 0; i < layers.length; i++) {
            var b = L.compBounds(layers[i], t), dx = 0, dy = 0;
            for (var h = 0; h < how.length; h++) {
                var w = L.norm(how[h]);
                if (w === "left") dx = box.left - b.left;
                else if (w === "right") dx = box.right - b.right;
                else if (w === "top") dy = box.top - b.top;
                else if (w === "bottom") dy = box.bottom - b.bottom;
                else if (w === "hcenter" || w === "centerx" || w === "horizontal") dx = (box.left + box.right) / 2 - b.cx;
                else if (w === "vcenter" || w === "centery" || w === "middle" || w === "vertical") dy = (box.top + box.bottom) / 2 - b.cy;
                else if (w === "center") { dx = (box.left + box.right) / 2 - b.cx; dy = (box.top + box.bottom) / 2 - b.cy; }
                else throw L.err("BAD_VALUE", "Unknown alignment '" + how[h] + "'.", "Use left, right, top, bottom, h_center, v_center or center.");
            }
            L.moveLayer(layers[i], dx, dy, t, notes);
        }
    } else if (op === "distribute") {
        var horiz = L.norm(a.axis || "horizontal").charAt(0) !== "v";
        var items = [];
        for (i = 0; i < layers.length; i++) items.push({ layer: layers[i], b: L.compBounds(layers[i], t) });
        items.sort(function (x, y) { return horiz ? x.b.left - y.b.left : x.b.top - y.b.top; });
        var fixed = L.has(a, "spacing");
        if (items.length < (fixed ? 2 : 3)) throw L.err("BAD_VALUE", "distribute needs at least 3 layers (or 2 with `spacing`).");
        var sum = 0;
        for (i = 0; i < items.length; i++) sum += horiz ? items[i].b.width : items[i].b.height;
        var span = horiz ? items[items.length - 1].b.right - items[0].b.left : items[items.length - 1].b.bottom - items[0].b.top;
        var gap = fixed ? L.toNumber(a.spacing, "spacing") : (span - sum) / (items.length - 1);
        var cursor = horiz ? items[0].b.left : items[0].b.top;
        for (i = 0; i < items.length; i++) {
            var bi = items[i].b;
            if (horiz) L.moveLayer(items[i].layer, cursor - bi.left, 0, t, notes);
            else L.moveLayer(items[i].layer, 0, cursor - bi.top, t, notes);
            cursor += (horiz ? bi.width : bi.height) + gap;
        }
    } else if (op === "fit") {
        var mode = L.norm(a.fit || "contain");
        for (i = 0; i < layers.length; i++) {
            var sp = layers[i].property("ADBE Transform Group").property("ADBE Scale");
            if (sp.numKeys || L.safe(function () { return sp.expressionEnabled && sp.expression !== ""; }, false)) { notes.push("'" + layers[i].name + "' scale is animated; not resized."); continue; }
            var fb = L.compBounds(layers[i], t);
            if (fb.width <= 0 || fb.height <= 0) { notes.push("'" + layers[i].name + "' has no visible size at this time."); continue; }
            var fx = (comp.width - 2 * margin) / fb.width, fy = (comp.height - 2 * margin) / fb.height;
            var s = sp.value.slice(0);
            if (mode === "stretch") { s[0] *= fx; s[1] *= fy; }
            else if (mode === "width") { s[0] *= fx; s[1] *= fx; }
            else if (mode === "height") { s[0] *= fy; s[1] *= fy; }
            else { var f = mode === "cover" || mode === "fill" ? Math.max(fx, fy) : Math.min(fx, fy); s[0] *= f; s[1] *= f; }
            sp.setValue(s);
            var nb = L.compBounds(layers[i], t);
            L.moveLayer(layers[i], comp.width / 2 - nb.cx, comp.height / 2 - nb.cy, t, notes);
        }
    } else if (op === "stagger" || op === "sequence") {
        var order = L.norm(a.order || "given"), list = layers.slice(0);
        if (order === "stack") list.sort(function (x, y) { return x.index - y.index; });
        else if (order === "reverse" || order === "reversestack") list.sort(function (x, y) { return y.index - x.index; });
        else if (order === "random") { for (i = list.length - 1; i > 0; i--) { var r = Math.floor(Math.random() * (i + 1)), tmp = list[i]; list[i] = list[r]; list[r] = tmp; } }
        var base = L.has(a, "start_time") ? L.toTime(a.start_time, comp, "start_time") : list[0].inPoint;
        if (!L.has(a, "start_time")) for (i = 1; i < list.length; i++) base = Math.min(base, list[i].inPoint);
        base = L.snapTime(base, comp, !L.has(a, "start_time"));
        // Move each layer so its in point lands on a whole frame (and its start time too).
        var moveTo = function (ly, t) { ly.startTime = L.snapTime(ly.startTime + (L.snapTime(t, comp, true) - ly.inPoint), comp, true); };
        if (op === "stagger") {
            var step = L.has(a, "step") ? L.toTime(a.step, comp, "step") : 0.1;
            if (Math.abs(step) < comp.frameDuration / 2) step = step < 0 ? -comp.frameDuration : comp.frameDuration;
            for (i = 0; i < list.length; i++) moveTo(list[i], base + i * step);
            if (!L.onFrame(step, comp)) L.warn("step " + L.round(step, 4) + "s is not a whole number of frames at " + L.round(comp.frameRate, 3) + " fps, so the gaps alternate; use frames, e.g. '2f' or '3f'.");
        } else {
            var overlap = L.has(a, "overlap") ? L.toTime(a.overlap, comp, "overlap") : 0, next = base;
            for (i = 0; i < list.length; i++) {
                moveTo(list[i], next);
                next = list[i].outPoint - overlap;
            }
        }
        layers = list;
    } else {
        throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.", "Use align, center, distribute, fit, stagger or sequence.");
    }
    var out = [];
    for (i = 0; i < layers.length; i++) {
        var o = { index: layers[i].index, name: layers[i].name, inPoint: L.round(layers[i].inPoint, 3), outPoint: L.round(layers[i].outPoint, 3) };
        var bb = L.safe(function () { return L.compBounds(layers[i], t); }, null);
        if (bb) o.bounds = L.roundBounds(bb);
        out.push(o);
    }
    if (notes.length) L.warn(notes.join(" "));
    return { operation: a.operation, layers: out };
});
