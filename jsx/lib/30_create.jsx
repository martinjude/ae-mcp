/* 30_create.jsx - compositions, layers and imports. */

/* Opening a comp ourselves is not a user switch (see L.stickyComp). */
L.openInViewer = function (comp) {
    var viewer = L.safe(function () { return comp.openInViewer(); }, null);
    var st = L.state();
    st.activeAfter = comp.id;
    st.ignoredActive = null;
    return viewer;
};

L.register("create_composition", { undo: true }, function (a) {
    var name = a.name || "Comp " + (L.allComps().length + 1);
    var w = Math.round(L.toNumber(L.has(a, "width") ? a.width : 1920, "width"));
    var h = Math.round(L.toNumber(L.has(a, "height") ? a.height : 1080, "height"));
    var fps = L.toNumber(L.has(a, "frame_rate") ? a.frame_rate : 30, "frame_rate");
    var dur = L.toTime(L.has(a, "duration") ? a.duration : 10, { frameRate: fps }, "duration");
    var pa = L.toNumber(L.has(a, "pixel_aspect") ? a.pixel_aspect : 1, "pixel_aspect");
    if (w < 4 || h < 4 || w > 30000 || h > 30000) throw L.err("BAD_VALUE", "Width/height must be between 4 and 30000 pixels.");
    if (dur <= 0 || dur > 10800) throw L.err("BAD_VALUE", "Duration must be between 0 and 10800 seconds.");
    var comp = app.project.items.addComp(name, w, h, pa, dur, fps);
    if (a.bg_color) comp.bgColor = L.toColor(a.bg_color, "bg_color");
    if (a.folder) comp.parentFolder = L.findOrCreateFolder(a.folder);
    L.rememberComp(comp);
    if (a.open === undefined || L.toBool(a.open)) L.openInViewer(comp);
    return { created: L.compSummary(comp) };
});

L.register("set_composition", { undo: true }, function (a) {
    var comp = L.findComp(a.comp), changed = [];
    if (L.has(a, "name")) { comp.name = String(a.name); changed.push("name"); }
    if (L.has(a, "width")) { comp.width = Math.round(L.toNumber(a.width, "width")); changed.push("width"); }
    if (L.has(a, "height")) { comp.height = Math.round(L.toNumber(a.height, "height")); changed.push("height"); }
    if (L.has(a, "pixel_aspect")) { comp.pixelAspect = L.toNumber(a.pixel_aspect, "pixel_aspect"); changed.push("pixelAspect"); }
    if (L.has(a, "frame_rate")) { comp.frameRate = L.toNumber(a.frame_rate, "frame_rate"); changed.push("frameRate"); }
    if (L.has(a, "duration")) { comp.duration = L.toTime(a.duration, comp, "duration"); changed.push("duration"); }
    if (L.has(a, "bg_color")) { comp.bgColor = L.toColor(a.bg_color, "bg_color"); changed.push("bgColor"); }
    if (L.has(a, "work_area_start")) { comp.workAreaStart = L.snapTime(L.toTime(a.work_area_start, comp), comp); changed.push("workAreaStart"); }
    if (L.has(a, "work_area_duration")) { comp.workAreaDuration = L.snapLength(L.toTime(a.work_area_duration, comp), comp, 1); changed.push("workAreaDuration"); }
    if (L.has(a, "motion_blur")) { comp.motionBlur = L.toBool(a.motion_blur); changed.push("motionBlur"); }
    if (L.has(a, "current_time")) { comp.time = L.snapTime(L.toTime(a.current_time, comp), comp); changed.push("currentTime"); }
    if (L.has(a, "folder")) { comp.parentFolder = L.findOrCreateFolder(a.folder); changed.push("folder"); }
    if (a.open_in_viewer) { L.openInViewer(comp); changed.push("openedInViewer"); }
    return { changed: changed, comp: L.compSummary(comp) };
});

L.LABELS = ["none", "red", "yellow", "aqua", "pink", "lavender", "peach", "seafoam", "blue", "green", "purple", "orange", "brown", "fuchsia", "cyan", "sandstone", "darkgreen"];

L.toLabel = function (v) {
    if (typeof v === "number" || /^\d+$/.test(String(v))) {
        var n = Number(v);
        if (n >= 0 && n <= 16) return n;
    }
    var i = L.indexOf(L.LABELS, L.norm(v));
    if (i >= 0) return i;
    throw L.err("BAD_VALUE", "Unknown label '" + v + "'.", "Use 0-16 or one of: " + L.LABELS.join(", "));
};

/* Options shared by every add_* layer command. Order matters: 3D before position. */
L.applyLayerCommon = function (layer, comp, a) {
    if (a.name) layer.name = String(a.name);
    if (L.has(a, "three_d") && layer instanceof AVLayer) layer.threeDLayer = L.toBool(a.three_d);
    if (L.has(a, "start_time")) layer.startTime = L.snapTime(L.toTime(a.start_time, comp, "start_time"), comp);
    if (L.has(a, "duration")) layer.outPoint = layer.inPoint + L.snapLength(L.toTime(a.duration, comp, "duration"), comp, 1);
    var tr = layer.property("ADBE Transform Group");
    if (L.has(a, "position")) L.setPropValue(tr.property("ADBE Position"), a.position, comp);
    if (L.has(a, "scale")) L.setPropValue(tr.property("ADBE Scale"), a.scale, comp);
    if (L.has(a, "rotation") && !(layer instanceof CameraLayer)) L.setPropValue(tr.property("ADBE Rotate Z"), a.rotation, comp);
    if (L.has(a, "opacity") && tr.property("ADBE Opacity")) L.setPropValue(tr.property("ADBE Opacity"), a.opacity, comp);
    if (L.has(a, "label")) layer.label = L.toLabel(a.label);
    if (L.has(a, "parent")) layer.parent = (a.parent === "" || a.parent === "none") ? null : L.findLayer(comp, a.parent);
    if (L.has(a, "blend_mode") && layer instanceof AVLayer) layer.blendingMode = L.enumValue(BlendingMode, L.BLEND_KEYS, a.blend_mode, "blend_mode");
    L.rememberComp(comp);
};

L.addedResult = function (layer, comp, extra) {
    var o = { layer: L.layerSummary(layer), comp: comp.name };
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) o[k] = extra[k];
    return o;
};

L.register("add_text_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var text = L.has(a, "text") ? String(a.text) : "Text";
    var layer;
    if (a.box_size) layer = comp.layers.addBoxText(L.toVector(a.box_size, "box_size", 2, 2), text.replace(/\r\n|\n/g, "\r"));
    else layer = comp.layers.addText(text.replace(/\r\n|\n/g, "\r"));
    var opts = {};
    for (var k in a) if (a.hasOwnProperty(k) && k !== "text") opts[k] = a[k];
    if (!L.has(opts, "font_size")) opts.font_size = 80;
    if (!L.has(opts, "color")) opts.color = [1, 1, 1];
    if (!L.has(opts, "justification")) opts.justification = "center";
    L.setTextOptions(layer, opts);
    if (a.center_anchor === undefined || L.toBool(a.center_anchor)) L.centerAnchor(layer);
    if (!L.has(a, "position")) layer.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp, { textDocument: L.textDocToObj(L.textProp(layer).value) });
});

L.register("add_solid_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var color = L.toColor(L.has(a, "color") ? a.color : [0.5, 0.5, 0.5], "color");
    var w = Math.round(L.has(a, "width") ? L.toNumber(a.width, "width") : comp.width);
    var h = Math.round(L.has(a, "height") ? L.toNumber(a.height, "height") : comp.height);
    var layer = comp.layers.addSolid(color, a.name || "Solid", w, h, comp.pixelAspect, comp.duration);
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp);
});

L.register("add_null_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var layer = comp.layers.addNull(comp.duration);
    if (!a.name) layer.name = "Null";
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp);
});

L.register("add_adjustment_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var layer = comp.layers.addSolid([1, 1, 1], a.name || "Adjustment Layer", comp.width, comp.height, comp.pixelAspect, comp.duration);
    layer.adjustmentLayer = true;
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp);
});

L.register("add_camera_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var layer = comp.layers.addCamera(a.name || "Camera", [comp.width / 2, comp.height / 2]);
    var opts = layer.property("ADBE Camera Options Group");
    if (L.has(a, "zoom")) opts.property("ADBE Camera Zoom").setValue(L.toNumber(a.zoom, "zoom"));
    if (L.has(a, "depth_of_field")) opts.property("ADBE Camera Depth of Field").setValue(L.toBool(a.depth_of_field) ? 1 : 0);
    if (L.has(a, "focus_distance")) opts.property("ADBE Camera Focus Distance").setValue(L.toNumber(a.focus_distance, "focus_distance"));
    if (L.has(a, "aperture")) opts.property("ADBE Camera Aperture").setValue(L.toNumber(a.aperture, "aperture"));
    if (L.has(a, "point_of_interest")) L.setPropValue(layer.property("ADBE Transform Group").property("ADBE Anchor Point"), a.point_of_interest, comp);
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp, { note: "Cameras only affect layers with 3D enabled (set_layer three_d: true)." });
});

L.LIGHT_KEYS = ["PARALLEL", "SPOT", "POINT", "AMBIENT"];

L.register("add_light_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var layer = comp.layers.addLight(a.name || "Light", [comp.width / 2, comp.height / 2]);
    layer.lightType = L.enumValue(LightType, L.LIGHT_KEYS, a.light_type || "point", "light_type");
    var opts = layer.property("ADBE Light Options Group");
    if (L.has(a, "color")) { var c = L.toColor(a.color, "color"); c.push(1); opts.property("ADBE Light Color").setValue(c); }
    if (L.has(a, "intensity")) opts.property("ADBE Light Intensity").setValue(L.toNumber(a.intensity, "intensity"));
    if (L.has(a, "casts_shadows")) opts.property("ADBE Light Casts Shadows").setValue(L.toBool(a.casts_shadows) ? 1 : 0);
    if (L.has(a, "cone_angle") && opts.property("ADBE Light Cone Angle")) opts.property("ADBE Light Cone Angle").setValue(L.toNumber(a.cone_angle, "cone_angle"));
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp, { note: "Lights only affect layers with 3D enabled (set_layer three_d: true)." });
});

/* ---------------------------------------------------------------- shapes */

L.ellipsePoints = function (cx, cy, rx, ry) {
    var k = 0.5523;
    return {
        vertices: [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]],
        inTangents: [[-rx * k, 0], [0, -ry * k], [rx * k, 0], [0, ry * k]],
        outTangents: [[rx * k, 0], [0, ry * k], [-rx * k, 0], [0, -ry * k]]
    };
};

/* Builds one vector group inside a shape layer. References are re-fetched after every addProperty
 * because After Effects invalidates sibling references when properties are added. */
L.buildShapeGroup = function (layer, a) {
    var kind = L.norm(a.shape || "rectangle");
    var size = a.size ? L.toArray(a.size, "size") : [400, 400];
    if (size.length === 1) size.push(size[0]);
    var root = function () { return layer.property("ADBE Root Vectors Group"); };
    var grp = root().addProperty("ADBE Vector Group");
    var gi = grp.propertyIndex;
    grp.name = a.group_name || (a.name ? a.name : "Shape");
    var contents = function () { return root().property(gi).property("ADBE Vectors Group"); };
    var p;
    if (kind === "rectangle" || kind === "rect" || kind === "square") {
        p = contents().addProperty("ADBE Vector Shape - Rect");
        p.property("ADBE Vector Rect Size").setValue(size.slice(0, 2));
        if (L.has(a, "roundness")) contents().property(1).property("ADBE Vector Rect Roundness").setValue(L.toNumber(a.roundness, "roundness"));
    } else if (kind === "ellipse" || kind === "circle" || kind === "oval") {
        p = contents().addProperty("ADBE Vector Shape - Ellipse");
        p.property("ADBE Vector Ellipse Size").setValue(size.slice(0, 2));
    } else if (kind === "polygon" || kind === "star") {
        p = contents().addProperty("ADBE Vector Shape - Star");
        p.property("ADBE Vector Star Type").setValue(kind === "star" ? 1 : 2);
        var star = contents().property(1);
        star.property("ADBE Vector Star Points").setValue(L.has(a, "points") ? L.toNumber(a.points, "points") : (kind === "star" ? 5 : 6));
        var outer = L.has(a, "outer_radius") ? L.toNumber(a.outer_radius, "outer_radius") : size[0] / 2;
        star.property("ADBE Vector Star Outer Radius").setValue(outer);
        if (kind === "star") star.property("ADBE Vector Star Inner Radius").setValue(L.has(a, "inner_radius") ? L.toNumber(a.inner_radius, "inner_radius") : outer * 0.45);
        // "Roundess" (sic) is After Effects' actual match name.
        if (L.has(a, "roundness")) L.safe(function () { star.property("ADBE Vector Star Outer Roundess").setValue(L.toNumber(a.roundness, "roundness")); });
    } else if (kind === "path" || kind === "line" || kind === "polyline" || kind === "custom") {
        var pts = a.path_points;
        if (!(pts instanceof Array) || pts.length < 2) throw L.err("BAD_VALUE", "shape 'path' needs `path_points`: [[x,y], [x,y], ...] (relative to the layer's position).");
        p = contents().addProperty("ADBE Vector Shape - Group");
        var closed = L.has(a, "closed") ? L.toBool(a.closed) : (kind !== "line" && kind !== "polyline");
        p.property("ADBE Vector Shape").setValue(L.toShape({ vertices: pts, closed: closed }));
    } else {
        throw L.err("BAD_VALUE", "Unknown shape '" + a.shape + "'.", "Use rectangle, ellipse, polygon, star or path.");
    }
    var strokeW = L.has(a, "stroke_width") ? L.toNumber(a.stroke_width, "stroke_width") : (L.has(a, "stroke_color") ? 4 : 0);
    if (strokeW > 0) {
        var st = contents().addProperty("ADBE Vector Graphic - Stroke");
        st.name = "Stroke";
        var sc = L.toColor(L.has(a, "stroke_color") ? a.stroke_color : [1, 1, 1], "stroke_color");
        sc.push(1);
        contents().property(st.propertyIndex).property("ADBE Vector Stroke Color").setValue(sc);
        contents().property(st.propertyIndex).property("ADBE Vector Stroke Width").setValue(strokeW);
    }
    var noFill = a.fill_color === "none" || a.fill_color === null || (L.has(a, "fill") && !L.toBool(a.fill));
    if (!noFill) {
        var fl = contents().addProperty("ADBE Vector Graphic - Fill");
        fl.name = "Fill";
        var fc = L.toColor(L.has(a, "fill_color") ? a.fill_color : [1, 1, 1], "fill_color");
        fc.push(1);
        contents().property(fl.propertyIndex).property("ADBE Vector Fill Color").setValue(fc);
    }
    if (L.has(a, "trim_paths") && L.toBool(a.trim_paths)) {
        var tp = contents().addProperty("ADBE Vector Filter - Trim");
        tp.name = "Trim Paths";
    }
    return root().property(gi);
};

L.register("add_shape_layer", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var layer = comp.layers.addShape();
    layer.name = a.name || (a.shape ? String(a.shape).charAt(0).toUpperCase() + String(a.shape).substr(1) : "Shape");
    var grp = L.buildShapeGroup(layer, a);
    if (!L.has(a, "position")) layer.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
    L.applyLayerCommon(layer, comp, a);
    return L.addedResult(layer, comp, {
        shapeGroup: L.propPath(grp),
        tip: "Shape geometry is centered on the layer position. Animate 'Fill Color', 'Stroke Width', etc. by name, or see get_properties."
    });
});

/* ---------------------------------------------------------------- footage */

L.IMPORT_AS = { footage: "FOOTAGE", composition: "COMP", comp: "COMP", compositioncroppedlayers: "COMP_CROPPED_LAYERS", croppedlayers: "COMP_CROPPED_LAYERS", project: "PROJECT" };

L.register("import_file", { undo: true }, function (a) {
    if (!a.path) throw L.err("BAD_VALUE", "Pass `path` (absolute file path).");
    var f = new File(L.expandPath(a.path));
    if (!f.exists) throw L.err("FILE_NOT_FOUND", "File not found: " + f.fsName, "Use an absolute path. On macOS: /Users/<you>/...; on Windows: C:\\\\...");
    var io = new ImportOptions(f);
    if (L.has(a, "sequence")) io.sequence = L.toBool(a.sequence);
    if (a.import_as) {
        var key = L.IMPORT_AS[L.norm(a.import_as)];
        if (!key) throw L.err("BAD_VALUE", "Unknown import_as '" + a.import_as + "'.", "Use footage, composition, composition_cropped_layers or project.");
        if (!io.canImportAs(ImportAsType[key])) throw L.err("BAD_VALUE", "This file can't be imported as " + a.import_as + ".");
        io.importAs = ImportAsType[key];
    }
    var item = app.project.importFile(io);
    if (a.name) item.name = String(a.name);
    if (a.folder) item.parentFolder = L.findOrCreateFolder(a.folder);
    var out = { item: L.itemSummary(item) };
    if (L.toBool(a.add_to_comp)) {
        var comp = L.findComp(a.comp);
        var layer = comp.layers.add(item);
        var la = {};
        for (var k in a) if (a.hasOwnProperty(k) && k !== "name") la[k] = a[k];
        if (a.layer_name) la.name = a.layer_name;
        L.applyLayerCommon(layer, comp, la);
        if (L.has(a, "fit")) L.fitLayer(layer, comp, a.fit);
        out.layer = L.layerSummary(layer);
        out.comp = comp.name;
    }
    return out;
});

/* Scale a layer to fit/fill the comp frame. */
L.fitLayer = function (layer, comp, mode) {
    mode = L.norm(mode);
    if (mode === "none" || mode === "false" || !layer.width) return;
    var sx = comp.width / layer.width * 100, sy = comp.height / layer.height * 100, s;
    if (mode === "fill" || mode === "cover") s = Math.max(sx, sy);
    else if (mode === "stretch") s = null;
    else s = Math.min(sx, sy);
    var tr = layer.property("ADBE Transform Group");
    tr.property("ADBE Scale").setValue(s === null ? [sx, sy] : [s, s]);
    tr.property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
};

L.register("add_project_item_to_comp", { undo: true }, function (a) {
    var comp = L.findComp(a.comp);
    var item = L.findItem(a.item);
    if (item === comp) throw L.err("BAD_VALUE", "A composition can't be added to itself.");
    if (item instanceof FolderItem) throw L.err("BAD_VALUE", "'" + item.name + "' is a folder; pass a composition or footage item.");
    var layer = comp.layers.add(item);
    L.applyLayerCommon(layer, comp, a);
    if (L.has(a, "fit")) L.fitLayer(layer, comp, a.fit);
    return L.addedResult(layer, comp);
});
