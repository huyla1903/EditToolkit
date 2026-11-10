/*
@title        Sequence (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Duplicates a sequence at another frame size. Premiere port of the
              Duplicate Comp tool in MotionToolkit/host/expression.jsx.
              - "max" / "min": clones the sequence, changes its frame size and rescales every
                video clip (Motion > Scale and Position, keyframes included) so the original
                frame covers (max) or fits inside (min) the new one.
              - "reframe": Premiere's Auto Reframe Sequence at the new aspect ratio (2020+),
                then resized to the exact width and height if Premiere picked another size.
              Nested sequences are shared with the original, as in AE. Every change is its own
              undo step (Premiere has no undo groups).
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var S = ET.sequence = {};

    function greatestCommonDivisor(a, b) {
        while (b) {
            var t = b;
            b = a % b;
            a = t;
        }
        return a;
    }

    function isDigit(ch) {
        return ch >= "0" && ch <= "9";
    }

    // Renames "AxB" tokens (x, :, or "by" separators) only when they describe the original:
    // its exact frame size (1920x1080) or its aspect ratio (16x9, 16:9). Appends the size otherwise.
    function buildDuplicateName(name, oldW, oldH, width, height) {
        var oldAspect = oldW / oldH;
        var divisor = greatestCommonDivisor(width, height);
        var ratioW = width / divisor;
        var ratioH = height / divisor;
        var tokenPattern = /([0-9]+)(\s*(?:[xX:]|by|BY|By)\s*)([0-9]+)/g;
        var result = "";
        var lastEnd = 0;
        var found = false;
        var match;

        name = String(name);
        while ((match = tokenPattern.exec(name)) !== null) {
            var start = match.index;
            var end = start + match[0].length;
            var a = parseInt(match[1], 10);
            var b = parseInt(match[3], 10);
            var replacement = null;

            if (start > 0 && isDigit(name.charAt(start - 1))) {
                continue;
            }

            if (a === oldW && b === oldH) {
                replacement = width + match[2] + height;
            } else if (a > 0 && b > 0 && a < 100 && b < 100 &&
                    Math.abs(a / b - oldAspect) / oldAspect < 0.01) {
                replacement = ratioW + match[2] + ratioH;
            }

            if (replacement !== null) {
                result += name.substring(lastEnd, start) + replacement;
                lastEnd = end;
                found = true;
            }
        }

        if (found) {
            return result + name.substring(lastEnd);
        }

        return name.replace(/[\s_\-]+$/, "") + " " + width + "x" + height;
    }

    // The sequence selected in the Project panel, or else the active sequence.
    function getTargetSequence() {
        var selection = P.getSelection();
        for (var i = 0; i < selection.length; i++) {
            if (P.isSequence(selection[i])) {
                var sequence = P.sequenceForItem(selection[i]);
                if (sequence) {
                    return sequence;
                }
            }
        }
        return app.project.activeSequence || null;
    }

    function frameSize(sequence) {
        return {
            width: Number(sequence.frameSizeHorizontal),
            height: Number(sequence.frameSizeVertical)
        };
    }

    function sequenceIds() {
        var ids = {};
        var list = P.allSequences();
        for (var i = 0; i < list.length; i++) {
            ids[String(list[i].sequenceID)] = true;
        }
        return ids;
    }

    function findNewSequence(idsBefore) {
        var list = P.allSequences();
        for (var i = 0; i < list.length; i++) {
            if (!idsBefore[String(list[i].sequenceID)]) {
                return list[i];
            }
        }
        return null;
    }

    function setFrameSize(sequence, width, height) {
        var settings = sequence.getSettings();
        settings.videoFrameWidth = width;
        settings.videoFrameHeight = height;
        sequence.setSettings(settings);
    }

    function findMotion(clip) {
        var components = clip.components;
        for (var i = 0; components && i < components.numItems; i++) {
            var component = components[i];
            if (component.matchName === "AE.ADBE Motion" || component.displayName === "Motion") {
                return component;
            }
        }
        return null;
    }

    // Motion properties by English name, with the standard index as fallback for localized UIs:
    // 0 Position, 1 Scale, 2 Scale Width.
    function findProperty(component, name, fallbackIndex) {
        var props = component.properties;
        for (var i = 0; i < props.numItems; i++) {
            if (props[i].displayName === name) {
                return props[i];
            }
        }
        return fallbackIndex < props.numItems ? props[fallbackIndex] : null;
    }

    // Applies fn to the static value or to every keyframe value.
    function mapProperty(prop, fn) {
        if (!prop) {
            return;
        }
        if (prop.isTimeVarying && prop.isTimeVarying()) {
            var keys = prop.getKeys();
            for (var k = 0; keys && k < keys.length; k++) {
                prop.setValueAtKey(keys[k], fn(prop.getValueAtKey(keys[k])), true);
            }
        } else {
            prop.setValue(fn(prop.getValue()), true);
        }
    }

    // Scales every video clip by `factor` around the frame centre. Motion > Position is
    // normalized (0..1 of the frame), so offsets from the centre are converted between frame sizes.
    function rescaleClips(sequence, oldSize, newSize, factor) {
        var tracks = sequence.videoTracks;
        var count = 0;
        var failed = 0;
        var kx = oldSize.width * factor / newSize.width;
        var ky = oldSize.height * factor / newSize.height;

        function scaleValue(v) {
            return Number(v) * factor;
        }

        function movePosition(v) {
            return [0.5 + (v[0] - 0.5) * kx, 0.5 + (v[1] - 0.5) * ky];
        }

        for (var t = 0; t < tracks.numTracks; t++) {
            var clips = tracks[t].clips;
            for (var c = 0; c < clips.numItems; c++) {
                try {
                    var motion = findMotion(clips[c]);
                    if (!motion) {
                        continue;
                    }
                    mapProperty(findProperty(motion, "Scale", 1), scaleValue);
                    mapProperty(findProperty(motion, "Scale Width", 2), scaleValue);
                    mapProperty(findProperty(motion, "Position", 0), movePosition);
                    count++;
                } catch (e) {
                    failed++;
                }
            }
        }

        return { count: count, failed: failed };
    }

    function parseSize(width, height) {
        var w = parseInt(width, 10);
        var h = parseInt(height, 10);
        if (isNaN(w) || isNaN(h) || w < 16 || h < 16 || w > 16384 || h > 16384) {
            return null;
        }
        return { width: w, height: h };
    }

    S.getSelectedSize = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }
        var sequence = getTargetSequence();
        if (!sequence) {
            return U.fail("Select a sequence in the Project panel, or open one in the Timeline.");
        }
        var size = frameSize(sequence);
        return U.ok("\"" + sequence.name + "\" is " + size.width + "x" + size.height + ".", {
            name: sequence.name,
            width: size.width,
            height: size.height
        });
    };

    S.duplicate = function (width, height, method) {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }
        if (method !== "max" && method !== "min" && method !== "reframe") {
            return U.fail("Unknown duplicate method: " + method);
        }

        var original = getTargetSequence();
        if (!original) {
            return U.fail("Select a sequence in the Project panel, or open one in the Timeline.");
        }

        var newSize = parseSize(width, height);
        if (!newSize) {
            return U.fail("Invalid width/height (allowed range 16-16384).");
        }

        var oldSize = frameSize(original);
        var newName = buildDuplicateName(original.name, oldSize.width, oldSize.height, newSize.width, newSize.height);
        var idsBefore = sequenceIds();
        var dup;
        var made;
        var rescaled;

        if (method === "reframe") {
            if (!original.autoReframeSequence) {
                return U.fail("Auto Reframe needs Premiere Pro 2020 (14.0) or newer.");
            }
            var divisor = greatestCommonDivisor(newSize.width, newSize.height);
            dup = original.autoReframeSequence(newSize.width / divisor, newSize.height / divisor,
                "default", newName, false);
            if (!dup) {
                dup = findNewSequence(idsBefore);
            }
            if (!dup) {
                return U.fail("Auto Reframe did not create a sequence. Check that the sequence has video clips.");
            }

            made = frameSize(dup);
            if (made.width !== newSize.width || made.height !== newSize.height) {
                // Same aspect ratio, other resolution: resize and scale everything by the same factor.
                setFrameSize(dup, newSize.width, newSize.height);
                rescaled = rescaleClips(dup, made, newSize, newSize.width / made.width);
            }

            return U.ok("Created \"" + dup.name + "\" with Auto Reframe" +
                (rescaled ? " (resized from " + made.width + "x" + made.height + ")." : "."));
        }

        original.clone();
        dup = findNewSequence(idsBefore);
        if (!dup) {
            return U.fail("Premiere did not create a copy of \"" + original.name + "\".");
        }

        dup.name = newName;
        setFrameSize(dup, newSize.width, newSize.height);

        var fx = newSize.width / oldSize.width;
        var fy = newSize.height / oldSize.height;
        var factor = method === "max" ? Math.max(fx, fy) : Math.min(fx, fy);
        rescaled = rescaleClips(dup, oldSize, newSize, factor);

        var msg = "Created \"" + dup.name + "\" (" + (method === "max" ? "cover" : "fit") +
            ", scale x" + Math.round(factor * 1000) / 1000 + "). Clips rescaled: " + rescaled.count;
        if (rescaled.failed > 0) {
            return U.warn(msg + "\n" + rescaled.failed + " clip(s) could not be rescaled.");
        }
        return U.ok(msg);
    };
})($.global.ET);
