/*
@title        Graphics (host)
@author       La Gia Huy
@since        2026-12-16
@updated      2026-12-16
@about        Flatten transforms: for each Premiere graphic (text/shape) clip selected in the
              active sequence, folds Video > Motion and Graphics > Vector Motion into one
              transform so the artist has a single place to adjust, without moving anything:
              - one layer (one Text or Shape): everything goes into that layer's Transform;
              - several layers: Video Motion goes into Vector Motion.
              The folded components are reset to their defaults. Each transform maps a point q to
              Position + Rotation * Scale * (q - Anchor Point); the outer ones are folded into the
              inner one (its Anchor Point is kept). Positions are 0..1 of the frame, so the maths
              runs in pixels. Skipped, with the reason: keyframed transforms, non-uniform scale on a
              component that would be folded away, Motion crop or clip effects (rendered before
              Motion), pinned layers (Responsive Design), After Effects Motion Graphics templates.
              Every value written is its own undo step (Premiere has no undo groups).
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var G = ET.graphics = {};

    var MOTION = "AE.ADBE Motion";
    var VECTOR = "AE.ADBE Graphic Group";
    var OPACITY = "AE.ADBE Opacity";
    var LAYER_KINDS = { "AE.ADBE Text": "Text", "AE.ADBE Shape": "Shape" };
    var EPS = 0.0001;
    var MAX_REASONS = 6;

    // Parameter names, with the index seen in Premiere 27.0 as fallback for localized UIs.
    var MOTION_PARAMS = {
        position: ["Position", 0], scale: ["Scale", 1], width: ["Scale Width", 2],
        uniform: ["Uniform Scale", 3], rotation: ["Rotation", 4], anchor: ["Anchor Point", 5]
    };
    var TEXT_PARAMS = {
        position: ["Position", 2], scale: ["Scale", 3], width: ["Horizontal Scale", 4],
        uniform: ["Uniform Scale", 5], rotation: ["Rotation", 6], anchor: ["Anchor Point", 8]
    };
    var SHAPE_PARAMS = {
        position: ["Position", 3], scale: ["Scale", 4], width: ["Horizontal Scale", 5],
        uniform: ["Uniform Scale", 6], rotation: ["Rotation", 7], anchor: ["Anchor Point", 9]
    };
    var CROP_NAMES = ["Crop Left", "Crop Top", "Crop Right", "Crop Bottom"];
    var PIN_NAMES = ["Left", "Top", "Right", "Bottom"];

    function findParam(component, name, fallbackIndex) {
        var props = component.properties;
        var i;
        for (i = 0; i < props.numItems; i++) {
            if (props[i].displayName === name) {
                return props[i];
            }
        }
        if (fallbackIndex !== undefined && fallbackIndex < props.numItems) {
            return props[fallbackIndex];
        }
        return null;
    }

    function findParamByName(component, name) {
        return findParam(component, name, undefined);
    }

    function near(a, b, tolerance) {
        return Math.abs(Number(a) - Number(b)) < (tolerance || EPS);
    }

    function isPoint(value) {
        return value instanceof Array && value.length >= 2 &&
            typeof value[0] === "number" && typeof value[1] === "number";
    }

    // Reads a transform in pixels. Returns null if a parameter is missing or not the expected type.
    function readTransform(component, names, label, frame) {
        var t = { component: component, label: label, params: {}, keyframed: false };
        var key, param, position, anchor, scale, width, uniform;

        for (key in names) {
            if (names.hasOwnProperty(key)) {
                param = findParam(component, names[key][0], names[key][1]);
                if (!param) {
                    return null;
                }
                t.params[key] = param;
                if (param.isTimeVarying()) {
                    t.keyframed = true;
                }
            }
        }

        position = t.params.position.getValue();
        anchor = t.params.anchor.getValue();
        scale = Number(t.params.scale.getValue());
        width = Number(t.params.width.getValue());
        uniform = t.params.uniform.getValue();
        if (!isPoint(position) || !isPoint(anchor) || isNaN(scale) || isNaN(width)) {
            return null;
        }

        t.original = {
            position: [position[0], position[1]],
            anchor: [anchor[0], anchor[1]],
            scale: scale,
            width: width,
            rotation: Number(t.params.rotation.getValue())
        };
        t.uniform = uniform === true || uniform === 1;
        t.pos = [position[0] * frame.width, position[1] * frame.height];
        t.anchor = [anchor[0] * frame.width, anchor[1] * frame.height];
        t.sy = scale / 100;
        t.sx = t.uniform ? t.sy : width / 100;
        t.rot = t.original.rotation;
        return t;
    }

    function apply(t, q) {
        var a = t.rot * Math.PI / 180;
        var c = Math.cos(a);
        var s = Math.sin(a);
        var dx = (q[0] - t.anchor[0]) * t.sx;
        var dy = (q[1] - t.anchor[1]) * t.sy;
        return [t.pos[0] + c * dx - s * dy, t.pos[1] + s * dx + c * dy];
    }

    // True when the transform leaves every point where it is (whatever the values).
    function isIdentity(t) {
        return !t.keyframed && near(t.sx, 1) && near(t.sy, 1) && near(t.rot % 360, 0) &&
            near(t.pos[0], t.anchor[0], 0.01) && near(t.pos[1], t.anchor[1], 0.01);
    }

    function isDefault(t) {
        var o = t.original;
        return near(o.position[0], 0.5) && near(o.position[1], 0.5) &&
            near(o.anchor[0], 0.5) && near(o.anchor[1], 0.5) &&
            near(o.scale, 100) && near(o.width, 100) && near(o.rotation, 0);
    }

    // The outer transform applied after the inner one, written as the inner one (same anchor).
    // Exact when the outer scale is uniform: rotation and uniform scale commute.
    function fold(outer, inner) {
        return {
            pos: apply(outer, inner.pos),
            anchor: inner.anchor,
            sx: inner.sx * outer.sx,
            sy: inner.sy * outer.sx,
            rot: inner.rot + outer.rot,
            uniform: inner.uniform
        };
    }

    function anyNonZero(component, names) {
        var i, param;
        for (i = 0; i < names.length; i++) {
            param = findParamByName(component, names[i]);
            if (param && (param.isTimeVarying() || Number(param.getValue()) !== 0)) {
                return true;
            }
        }
        return false;
    }

    function anyPinned(component) {
        var i, param;
        for (i = 0; i < PIN_NAMES.length; i++) {
            param = findParamByName(component, PIN_NAMES[i]);
            if (param && param.getValue() === true) {
                return true;
            }
        }
        return false;
    }

    function setIfChanged(param, value, current) {
        var same;
        if (value instanceof Array) {
            same = near(value[0], current[0]) && near(value[1], current[1]);
        } else {
            same = near(value, current);
        }
        if (!same) {
            param.setValue(value, true);
        }
    }

    function writeTarget(t, result, frame) {
        var o = t.original;
        setIfChanged(t.params.position, [result.pos[0] / frame.width, result.pos[1] / frame.height], o.position);
        setIfChanged(t.params.rotation, result.rot, o.rotation);
        setIfChanged(t.params.scale, result.sy * 100, o.scale);
        if (!t.uniform) {
            setIfChanged(t.params.width, result.sx * 100, o.width);
        }
    }

    function targetMatches(t, result, frame) {
        var position = t.params.position.getValue();
        var ok = near(position[0], result.pos[0] / frame.width, 0.0005) &&
            near(position[1], result.pos[1] / frame.height, 0.0005) &&
            near(t.params.rotation.getValue(), result.rot, 0.01) &&
            near(t.params.scale.getValue(), result.sy * 100, 0.01);
        if (ok && !t.uniform) {
            ok = near(t.params.width.getValue(), result.sx * 100, 0.01);
        }
        return ok;
    }

    function restore(t) {
        var o = t.original;
        t.params.position.setValue(o.position, true);
        t.params.rotation.setValue(o.rotation, true);
        t.params.scale.setValue(o.scale, true);
        t.params.width.setValue(o.width, true);
    }

    function resetToDefault(t) {
        var o = t.original;
        setIfChanged(t.params.position, [0.5, 0.5], o.position);
        setIfChanged(t.params.anchor, [0.5, 0.5], o.anchor);
        setIfChanged(t.params.scale, 100, o.scale);
        setIfChanged(t.params.width, 100, o.width);
        setIfChanged(t.params.rotation, 0, o.rotation);
    }

    // Why an outer transform cannot be folded away, or "" if it can.
    function foldProblem(outer, blockers) {
        if (isIdentity(outer)) {
            return "";
        }
        if (outer.keyframed) {
            return outer.label + " is keyframed";
        }
        if (!near(outer.sx, outer.sy)) {
            return outer.label + " has non-uniform scale";
        }
        return blockers || "";
    }

    // Returns { status: "done" | "flat" | "skip", target, reason }.
    function flattenClip(clip, frame) {
        var components = clip.components;
        var motion = null;
        var vector = null;
        var layers = [];
        var others = [];
        var component, matchName, i, mgt;
        var motionT, vectorT, layerT, target, outers, result, motionBlockers, problem, kind;

        mgt = null;
        try {
            mgt = clip.isMGT() ? clip.getMGTComponent() : null;
        } catch (e) {
            mgt = null;
        }
        if (mgt) {
            return { status: "skip", reason: "After Effects Motion Graphics template" };
        }

        for (i = 0; components && i < components.numItems; i++) {
            component = components[i];
            matchName = component.matchName;
            if (matchName === MOTION) {
                motion = component;
            } else if (matchName === VECTOR) {
                vector = component;
            } else if (LAYER_KINDS[matchName]) {
                layers.push(component);
            } else if (matchName !== OPACITY) {
                others.push(component.displayName);
            }
        }

        if (!vector || !motion) {
            return { status: "skip", reason: "not a Premiere graphic" };
        }

        motionT = readTransform(motion, MOTION_PARAMS, "Video Motion", frame);
        vectorT = readTransform(vector, MOTION_PARAMS, "Vector Motion", frame);
        if (!motionT || !vectorT) {
            return { status: "skip", reason: "could not read Motion / Vector Motion" };
        }

        // Effects and Motion's crop are rendered before Motion's transform: moving it would change them.
        motionBlockers = "";
        if (anyNonZero(motion, CROP_NAMES)) {
            motionBlockers = "Video Motion has a crop";
        } else if (others.length > 0) {
            motionBlockers = "the clip has " + others.join(", ") + " (rendered before Video Motion)";
        }

        // Prefer the single layer's Transform, otherwise Vector Motion.
        target = null;
        outers = null;
        problem = "";
        if (layers.length === 1 && others.length === 0) {
            kind = LAYER_KINDS[layers[0].matchName];
            layerT = readTransform(layers[0], kind === "Text" ? TEXT_PARAMS : SHAPE_PARAMS, kind + " Transform", frame);
            if (!layerT) {
                problem = "could not read the " + kind + " Transform";
            } else if (layerT.keyframed) {
                problem = kind + " Transform is keyframed";
            } else if (anyPinned(layers[0])) {
                problem = "the layer is pinned (Responsive Design)";
            } else {
                problem = foldProblem(vectorT, "") || foldProblem(motionT, motionBlockers);
            }
            if (!problem) {
                target = layerT;
                outers = [vectorT, motionT];
            }
        }

        // Fallback: fold Video Motion into Vector Motion only.
        if (!target) {
            problem = foldProblem(motionT, motionBlockers);
            if (!problem && vectorT.keyframed && !isIdentity(motionT)) {
                problem = "Vector Motion is keyframed";
            }
            if (problem) {
                return { status: "skip", reason: problem };
            }
            target = vectorT;
            outers = [motionT];
        }

        // Nothing to do when every folded component is already at its default.
        for (i = 0; i < outers.length; i++) {
            if (!isDefault(outers[i])) {
                break;
            }
        }
        if (i === outers.length) {
            return { status: "flat", target: target.label };
        }

        result = { pos: target.pos, anchor: target.anchor, sx: target.sx, sy: target.sy, rot: target.rot, uniform: target.uniform };
        for (i = 0; i < outers.length; i++) {
            if (!isIdentity(outers[i])) {
                result = fold(outers[i], result);
            }
        }

        writeTarget(target, result, frame);
        if (!targetMatches(target, result, frame)) {
            restore(target);
            return { status: "skip", reason: target.label + " did not accept the new values (out of range?); left unchanged" };
        }
        for (i = 0; i < outers.length; i++) {
            resetToDefault(outers[i]);
        }
        return { status: "done", target: target.label };
    }

    G.flattenTransforms = function () {
        var sequence, selection, frame, clip, outcome, i;
        var done = 0;
        var flat = 0;
        var targets = {};
        var reasons = [];
        var skipped = 0;
        var parts, key, msg;

        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }
        sequence = app.project.activeSequence;
        if (!sequence) {
            return U.fail("Open a sequence and select its graphic clips first.");
        }
        selection = sequence.getSelection();
        if (!selection || selection.length === 0) {
            return U.fail("Select one or more graphic (text/shape) clips in the Timeline.");
        }

        frame = { width: Number(sequence.frameSizeHorizontal), height: Number(sequence.frameSizeVertical) };

        for (i = 0; i < selection.length; i++) {
            clip = selection[i];
            if (clip.mediaType !== "Video") {
                continue;
            }
            try {
                outcome = flattenClip(clip, frame);
            } catch (e) {
                outcome = { status: "skip", reason: e.toString() };
            }
            if (outcome.status === "done") {
                done++;
                targets[outcome.target] = (targets[outcome.target] || 0) + 1;
            } else if (outcome.status === "flat") {
                flat++;
            } else {
                skipped++;
                if (reasons.length < MAX_REASONS) {
                    reasons.push(clip.name + ": " + outcome.reason);
                }
            }
        }

        if (done === 0 && flat === 0 && skipped === 0) {
            return U.fail("No video clips in the selection.");
        }

        parts = [];
        for (key in targets) {
            if (targets.hasOwnProperty(key)) {
                parts.push(targets[key] + " into " + key);
            }
        }
        msg = done > 0 ? "Flattened " + done + " clip(s): " + parts.join(", ") + "." : "Nothing flattened.";
        if (flat > 0) {
            msg += " " + flat + " already flat.";
        }
        if (skipped > 0) {
            msg += "\nSkipped " + skipped + ":\n" + reasons.join("\n") + (skipped > reasons.length ? "\n..." : "");
            return U.warn(msg);
        }
        return U.ok(msg);
    };
})($.global.ET);
