/* 57_copy.jsx - motion references: animations the user made by hand (usually in a comp named
 * "Motion References") that the model reads and copies onto other layers, adapted to them. */

/* Comp or folder names that mark hand-made reference animations ("Motion References", "REF",
 * "Anim library", French "References" with accents...). */
L.REF_RE = /(^|[^a-z])(refs?|r.f.rences?|motion\s*(refs?|library|lib|kit)|anim(ation)?s?\s*(refs?|library|lib|kit))([^a-z]|$)/i;

L.isRefComp = function (c) {
    if (L.REF_RE.test(c.name)) return true;
    var f = c.parentFolder;
    return !!f && f !== app.project.rootFolder && L.REF_RE.test(f.name);
};

/* Keyframed (and optionally expression-driven) properties of a layer, markers and time remapping excluded. */
L.animatedProps = function (layer, withExpressions, max) {
    var out = [];
    max = max || 100;
    (function visit(g, depth) {
        for (var j = 1; j <= g.numProperties && out.length < max; j++) {
            var q = g.property(j);
            if (q.matchName === "ADBE Marker" || q.matchName === "ADBE Time Remapping") continue;
            if (q.propertyType === PropertyType.PROPERTY) {
                var expr = withExpressions && L.safe(function () { return q.expressionEnabled && q.expression !== ""; }, false);
                if (q.numKeys > 0 || expr) out.push(q);
            } else if (depth < 10) {
                visit(q, depth + 1);
            }
        }
    })(layer, 0);
    return out;
};

/* Short, language-independent name for a property (transform ones), else its display name. */
L.shortPropName = function (p) {
    return L.TRANSFORM_KEYS[p.matchName] || p.name;
};

/* Hand-made reference animations in the project, for ae_status and the project snapshot. */
L.motionRefs = function (maxComps, maxLayers) {
    var comps = L.allComps(), out = [], t0 = new Date().getTime();
    for (var i = 0; i < comps.length && out.length < (maxComps || 3); i++) {
        var c = comps[i];
        if (!L.isRefComp(c)) continue;
        var layers = [];
        for (var j = 1; j <= c.numLayers && layers.length < (maxLayers || 15); j++) {
            if (new Date().getTime() - t0 > 1500) break;
            var ly = c.layer(j), props = L.animatedProps(ly, true, 30), names = [], from = null, to = null;
            if (!props.length) continue;
            for (var k = 0; k < props.length; k++) {
                var nm = L.shortPropName(props[k]);
                if (L.indexOf(names, nm) < 0 && names.length < 6) names.push(nm);
                if (props[k].numKeys) {
                    var a = props[k].keyTime(1), b = props[k].keyTime(props[k].numKeys);
                    from = from === null ? a : Math.min(from, a);
                    to = to === null ? b : Math.max(to, b);
                }
            }
            var o = { layer: ly.name, animates: names };
            if (from !== null) { o.from = L.round(from, 3); o.to = L.round(to, 3); }
            var mk = L.safe(function () { return ly.property("ADBE Marker"); }, null);
            if (mk && mk.numKeys) { var cm = L.safe(function () { return mk.keyValue(1).comment; }, ""); if (cm) o.note = cm; }
            layers.push(o);
        }
        out.push({ comp: c.name, layers: layers });
    }
    return out;
};

/* Transform properties adapt to the target: scale and opacity proportionally (a 90% click on a layer
 * at 50% gives 45%), position, anchor and rotation as offsets from the rest pose. Everything else
 * (effects, text animators, colors, paths...) copies as-is: its values mean the same on any layer. */
L.COPY_RELATIVE_GROUPS = { "ADBE Transform Group": 1, "ADBE Vector Transform Group": 1 };
L.COPY_RATIO = { "ADBE Scale": 1, "ADBE Opacity": 1, "ADBE Text Scale 3D": 1, "ADBE Text Opacity": 1, "ADBE Vector Scale": 1,
    "ADBE Vector Group Opacity": 1, "ADBE Vector Fill Opacity": 1, "ADBE Vector Stroke Opacity": 1, "ADBE Vector Repeater Scale": 1 };

L.copyKind = function (p) {
    var T = PropertyValueType, t = p.propertyValueType;
    if (t !== T.OneD && t !== T.TwoD && t !== T.ThreeD && t !== T.TwoD_SPATIAL && t !== T.ThreeD_SPATIAL) return "abs";
    if (!L.safe(function () { return p.isInterpolationTypeValid(KeyframeInterpolationType.LINEAR); }, true)) return "abs"; // menus, checkboxes
    var g = L.safe(function () { return p.parentProperty.matchName; }, "");
    if (!L.COPY_RELATIVE_GROUPS[g]) return "abs";
    return L.COPY_RATIO[p.matchName] ? "ratio" : "offset";
};

/* Fit an array value to `n` components (2D <-> 3D), padding with `fill`'s components or 0. */
L.fitDims = function (v, n, fill) {
    if (!(v instanceof Array)) return v;
    var o = [];
    for (var i = 0; i < n; i++) o.push(i < v.length ? v[i] : (fill instanceof Array && i < fill.length ? fill[i] : 0));
    return o;
};

L.dimsOf = function (p) {
    var v = L.safe(function () { return p.value; }, null);
    return v instanceof Array ? v.length : 1;
};

/* Find a layer by exact name (case-insensitive) without throwing. */
L.layerNamed = function (comp, name) {
    var n = String(name).toLowerCase();
    for (var i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name.toLowerCase() === n) return comp.layer(i);
    return null;
};

/* Add the source's effect to the target (same match name and name, static values copied) so its
 * animated parameters have somewhere to go. Returns the path prefix to use on the target, or null. */
L.copyEffectTo = function (srcProp, target, comp, notes) {
    var fx = srcProp; // layer (0) > Effects (1) > effect (2) > parameter (3+)
    while (fx && fx.propertyDepth > 2) fx = fx.parentProperty;
    if (!fx || !fx.parentProperty || fx.parentProperty.matchName !== "ADBE Effect Parade") return null;
    var parade = target.property("ADBE Effect Parade");
    if (!parade || !parade.canAddProperty(fx.matchName)) return null;
    var idx = parade.addProperty(fx.matchName).propertyIndex;
    var nfx = function () { return target.property("ADBE Effect Parade").property(idx); };
    L.safe(function () { nfx().name = fx.name; });
    for (var i = 1; i <= fx.numProperties; i++) {
        var sp = fx.property(i);
        if (sp.propertyType !== PropertyType.PROPERTY || sp.numKeys || sp.propertyValueType === PropertyValueType.NO_VALUE || sp.propertyValueType === PropertyValueType.CUSTOM_VALUE) continue;
        L.safe(function () { nfx().property(i).setValue(sp.value); });
    }
    notes.push("added effect '" + fx.name + "'");
    return L.propPath(nfx());
};

L.register("copy_animation", { undo: true }, function (a) {
    if (!L.has(a, "from_layer")) throw L.err("BAD_VALUE", "Pass `from_layer`: the layer whose animation to copy (often in a 'Motion References' comp).");
    var comp = L.findComp(a.comp), srcComp = null, src = null, i, j, k;
    if (L.has(a, "from_comp")) srcComp = L.findComp(a.from_comp);
    else {
        // Look in the reference comps first, then in the target comp.
        var comps = L.allComps(), hits = [];
        for (i = 0; i < comps.length; i++) if (comps[i] !== comp && L.isRefComp(comps[i])) { var h = L.layerNamed(comps[i], a.from_layer); if (h) hits.push(h); }
        if (hits.length === 1) { src = hits[0]; srcComp = src.containingComp; }
        else srcComp = comp;
    }
    if (!src) src = L.findLayer(srcComp, a.from_layer);
    var targets = L.has(a, "layers") ? L.findLayers(comp, a.layers) : (L.has(a, "layer") ? [L.findLayer(comp, a.layer)] : L.findLayers(comp, undefined));
    var absolute = L.norm(a.values || "relative") === "absolute";
    var restFirst = L.norm(a.rest || "end") === "start" || L.norm(a.rest || "") === "first";

    var props = [];
    if (a.properties instanceof Array && a.properties.length) {
        for (i = 0; i < a.properties.length; i++) props.push(L.resolveProperty(src, a.properties[i]));
    } else props = L.animatedProps(src, a.include_expressions === undefined || L.toBool(a.include_expressions));
    var keyed = [], t0 = null, t1 = null;
    for (i = 0; i < props.length; i++) {
        if (!props[i].numKeys) continue;
        keyed.push(props[i]);
        t0 = t0 === null ? props[i].keyTime(1) : Math.min(t0, props[i].keyTime(1));
        t1 = t1 === null ? props[i].keyTime(props[i].numKeys) : Math.max(t1, props[i].keyTime(props[i].numKeys));
    }
    if (!props.length) throw L.err("NO_ANIMATION", "Layer '" + src.name + "' in '" + srcComp.name + "' has no keyframes or expressions to copy.", "get_layer shows a layer's animated properties.");
    if (t0 === null) { t0 = 0; t1 = 0; }
    var span = t1 - t0, scale = 1;
    if (L.has(a, "duration")) {
        if (span <= 0) throw L.err("BAD_VALUE", "duration needs a source animation with keyframes at different times.");
        scale = L.toTime(a.duration, comp, "duration") / span;
    } else if (L.has(a, "speed")) scale = 1 / L.toNumber(a.speed, "speed");
    if (!(scale > 0)) throw L.err("BAD_VALUE", "duration/speed must be positive.");
    var stagger = L.has(a, "stagger") ? L.toTime(a.stagger, comp, "stagger") : 0;
    var half = comp.frameDuration / 2, results = [];

    for (var ti = 0; ti < targets.length; ti++) {
        var tg = targets[ti], done = [], skipped = [], notes = [];
        if (tg === src) { results.push({ layer: tg.name, skipped: ["this is the source layer"] }); continue; }
        var start;
        if (L.has(a, "start_time")) start = L.toTime(a.start_time, comp, "start_time");
        else if (L.has(a, "end_time")) start = L.toTime(a.end_time, comp, "end_time") - span * scale;
        else start = restFirst ? tg.outPoint - comp.frameDuration - span * scale : tg.inPoint;
        start = L.snapTime(start + ti * stagger, comp, !L.has(a, "start_time") && !L.has(a, "end_time"));
        var mapT = function (t) { return L.snapTime(start + (t - t0) * scale, comp, true); };
        var pasteFrom = mapT(t0), pasteTo = mapT(t1);

        for (i = 0; i < props.length; i++) {
            var p = props[i], path = L.propPath(p), label = L.shortPropName(p);
            var q = L.walk(tg, L.splitPath(path));
            if ((!q || q.propertyType !== PropertyType.PROPERTY) && /^ADBE Effect Parade\//.test(path) && (a.add_missing_effects === undefined || L.toBool(a.add_missing_effects))) {
                var fxPath = L.copyEffectTo(p, tg, comp, notes);
                if (fxPath) {
                    var segs = L.splitPath(path);
                    q = L.walk(tg, L.splitPath(fxPath).concat(segs.slice(2)));
                }
            }
            if (!q || q.propertyType !== PropertyType.PROPERTY) { skipped.push(label + ": no '" + path + "' on this layer"); continue; }
            if (L.safe(function () { return q.dimensionsSeparated; }, false) !== L.safe(function () { return p.dimensionsSeparated; }, false)) { skipped.push(label + ": position dimensions are separated on one layer and not the other"); continue; }
            var kind = absolute ? "abs" : L.copyKind(p);
            if (L.copyKind(q) === "abs" && kind !== "abs") kind = "abs";
            if (p.numKeys && !q.canVaryOverTime) { skipped.push(label + ": can't be animated on this layer"); continue; }

            if (p.numKeys) {
                var n = L.dimsOf(q), restK = restFirst ? 1 : p.numKeys;
                var srcRest = p.keyValue(restK);
                var base = L.safe(function () { return q.numKeys ? q.valueAtTime(mapT(p.keyTime(restK)), true) : q.value; }, null);
                if (kind !== "abs" && base === null) kind = "abs";
                var vec = srcRest instanceof Array, factors = [];
                for (j = 0; j < n; j++) {
                    var sr = vec ? (j < srcRest.length ? srcRest[j] : 0) : srcRest, bs = base instanceof Array ? (j < base.length ? base[j] : 0) : base;
                    factors.push(kind === "ratio" && Math.abs(sr) > 1e-6 ? bs / sr : 1);
                }
                var mapV = function (v) {
                    if (kind === "abs") return vec ? L.fitDims(v, n, base) : v;
                    if (!vec) {
                        if (kind === "ratio" && Math.abs(srcRest) > 1e-6) return base * v / srcRest;
                        return base + (v - srcRest);
                    }
                    var o = [];
                    for (var d = 0; d < n; d++) {
                        var vv = d < v.length ? v[d] : (d < srcRest.length ? srcRest[d] : 0), rr = d < srcRest.length ? srcRest[d] : vv;
                        var bb = base instanceof Array ? (d < base.length ? base[d] : rr) : base;
                        o.push(kind === "ratio" && Math.abs(rr) > 1e-6 ? bb * vv / rr : bb + (vv - rr));
                    }
                    return o;
                };
                // Replace what is already there in the pasted range (or everything with clear_existing).
                if (L.toBool(a.clear_existing)) { for (k = q.numKeys; k >= 1; k--) q.removeKey(k); }
                else for (k = q.numKeys; k >= 1; k--) { var kt = q.keyTime(k); if (kt >= pasteFrom - half && kt <= pasteTo + half) q.removeKey(k); }
                var snaps = [], times = [], clash = 0;
                for (k = 1; k <= p.numKeys; k++) {
                    var s = L.keySnapshot(p, k), nt = mapT(s.time);
                    if (times.length && Math.abs(times[times.length - 1] - nt) <= half) { clash++; snaps.pop(); times.pop(); }
                    snaps.push(s);
                    times.push(nt);
                }
                try {
                    for (k = 0; k < snaps.length; k++) q.setValueAtTime(times[k], mapV(snaps[k].value));
                } catch (eSet) { skipped.push(label + ": " + L.formatError(eSet).message); continue; }
                var easeN = L.easeCount(q);
                var easeArr = function (arr) {
                    if (!arr) return null;
                    var out = [];
                    for (var d = 0; d < (q.isSpatial ? 1 : easeN); d++) {
                        var e = arr[Math.min(d, arr.length - 1)];
                        out.push(new KeyframeEase(e.speed * (q.isSpatial ? 1 : factors[Math.min(d, factors.length - 1)]) / scale, e.influence));
                    }
                    return out;
                };
                for (k = 0; k < snaps.length; k++) {
                    var sk = snaps[k], adj = { time: times[k], value: null, inType: sk.inType, outType: sk.outType, cont: sk.cont, auto: sk.auto,
                        inEase: easeArr(sk.inEase), outEase: easeArr(sk.outEase) };
                    if (p.isSpatial && q.isSpatial && sk.inTan && sk.outTan) {
                        adj.inTan = L.fitDims(sk.inTan, n, null); adj.outTan = L.fitDims(sk.outTan, n, null);
                        adj.sCont = sk.sCont; adj.sAuto = sk.sAuto; adj.roving = sk.roving;
                    }
                    L.keyRestore(q, q.nearestKeyIndex(times[k]), adj, false);
                }
                for (k = 1; k < snaps.length - 1; k++) if (snaps[k].roving) L.safe(function () { q.setRovingAtKey(q.nearestKeyIndex(times[k]), true); });
                if (clash) notes.push(label + ": " + clash + " key(s) merged (two source keys on one frame after retiming)");
                if (!L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false) && L.safe(function () { return q.expressionEnabled && q.expression !== ""; }, false)) {
                    notes.push(label + " has an expression on this layer, which overrides the copied keys");
                }
                done.push(label + (kind === "abs" ? "" : " (" + (kind === "ratio" ? "proportional" : "offset") + ")"));
            }
            var hasExpr = L.safe(function () { return p.expressionEnabled && p.expression !== ""; }, false);
            if (hasExpr && (a.include_expressions === undefined || L.toBool(a.include_expressions))) {
                if (!q.canSetExpression) { skipped.push(label + ": can't hold an expression"); continue; }
                q.expression = p.expression;
                var xe = L.safe(function () { return q.expressionError; }, "");
                if (xe) notes.push(label + " expression error on this layer: " + xe);
                if (!p.numKeys) done.push(label + " (expression)");
            }
        }
        var r = { layer: tg.name, start: L.round(pasteFrom, 3), end: L.round(pasteTo, 3), copied: done };
        if (skipped.length) r.skipped = skipped;
        if (notes.length) r.notes = notes;
        if (pasteFrom < tg.inPoint - half || pasteTo > tg.outPoint + half) r.outsideLayer = "Some keys fall outside the layer's in/out points (" + L.round(tg.inPoint, 3) + "-" + L.round(tg.outPoint, 3) + "s); move them or extend the layer with set_layer.";
        results.push(r);
    }
    return {
        from: { comp: srcComp.name, layer: src.name, span: [L.round(t0, 3), L.round(t1, 3)] },
        mode: absolute ? "absolute values" : "relative to each target's current pose (rest pose = source's " + (restFirst ? "first" : "last") + " keyframe)",
        timing: scale === 1 ? "original" : "x" + L.round(scale, 3),
        targets: results,
        tip: "Check with capture_frame frames: 6. Retime with edit_keyframes; values are adapted to each layer, easing is kept."
    };
});
