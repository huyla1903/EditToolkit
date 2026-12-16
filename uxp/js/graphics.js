/*
@title        Flatten transforms (UXP)
@author       La Gia Huy
@since        2026-12-16
@updated      2026-12-16
@about        Flatten transforms (UXP). Same rules and maths as cep/host/graphics.jsx: for each Premiere
              graphic (text/shape) clip selected in the active sequence, folds Video > Motion and
              Graphics > Vector Motion into one transform without moving anything:
              - one layer (one Text or Shape): everything goes into that layer's Transform;
              - several layers: Video Motion goes into Vector Motion.
              The folded components are reset to their defaults. Each transform maps a point q to
              Position + Rotation * Scale * (q - Anchor Point); the outer ones are folded into the
              inner one (its Anchor Point is kept). Positions are 0..1 of the frame, so the maths runs
              in pixels. Skipped, with the reason: keyframed transforms, non-uniform scale on a
              component that would be folded away, Motion crop or clip effects (rendered before
              Motion), pinned layers (Responsive Design), clips with components this tool does not
              know (e.g. After Effects Motion Graphics templates).
              All clips are written in one transaction (one undo step); clips whose values Premiere
              did not accept are put back in a second one.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const ppro = ET.ppro;

    const MOTION = "AE.ADBE Motion";
    const VECTOR = "AE.ADBE Graphic Group";
    const OPACITY = "AE.ADBE Opacity";
    const LAYER_KINDS = { "AE.ADBE Text": "Text", "AE.ADBE Shape": "Shape" };
    const EPS = 0.0001;
    const MAX_REASONS = 6;

    // Parameter names, with the index seen in Premiere 27.0 (CEP probe) as fallback for localized UIs.
    const MOTION_PARAMS = {
        position: ["Position", 0], scale: ["Scale", 1], width: ["Scale Width", 2],
        uniform: ["Uniform Scale", 3], rotation: ["Rotation", 4], anchor: ["Anchor Point", 5]
    };
    const TEXT_PARAMS = {
        position: ["Position", 2], scale: ["Scale", 3], width: ["Horizontal Scale", 4],
        uniform: ["Uniform Scale", 5], rotation: ["Rotation", 6], anchor: ["Anchor Point", 8]
    };
    const SHAPE_PARAMS = {
        position: ["Position", 3], scale: ["Scale", 4], width: ["Horizontal Scale", 5],
        uniform: ["Uniform Scale", 6], rotation: ["Rotation", 7], anchor: ["Anchor Point", 9]
    };
    const CROP_NAMES = ["Crop Left", "Crop Top", "Crop Right", "Crop Bottom"];
    const PIN_NAMES = ["Left", "Top", "Right", "Bottom"];

    const near = (a, b, tolerance = EPS) => Math.abs(Number(a) - Number(b)) < tolerance;

    function findParam(component, name, fallbackIndex) {
        const count = component.getParamCount();
        for (let i = 0; i < count; i++) {
            const param = component.getParam(i);
            if (param.displayName === name) {
                return param;
            }
        }
        return fallbackIndex !== undefined && fallbackIndex < count ? component.getParam(fallbackIndex) : null;
    }

    async function readValue(param) {
        const keyframe = await param.getStartValue();
        return keyframe && keyframe.value ? keyframe.value.value : undefined;
    }

    // PointF ({ x, y }) or [x, y] -> [x, y].
    function toPoint(value) {
        if (value && typeof value.x === "number" && typeof value.y === "number") {
            return [value.x, value.y];
        }
        if (Array.isArray(value) && value.length >= 2) {
            return [Number(value[0]), Number(value[1])];
        }
        return null;
    }

    // Reads a transform in pixels. Returns null if a parameter is missing or not the expected type.
    async function readTransform(component, names, label, frame) {
        const t = { label, params: {}, keyframed: false };
        for (const key of Object.keys(names)) {
            const param = findParam(component, names[key][0], names[key][1]);
            if (!param) {
                return null;
            }
            t.params[key] = param;
            if (await param.isTimeVarying()) {
                t.keyframed = true;
            }
        }

        const position = toPoint(await readValue(t.params.position));
        const anchor = toPoint(await readValue(t.params.anchor));
        const scale = Number(await readValue(t.params.scale));
        const width = Number(await readValue(t.params.width));
        const uniform = await readValue(t.params.uniform);
        const rotation = Number(await readValue(t.params.rotation));
        if (!position || !anchor || isNaN(scale) || isNaN(width) || isNaN(rotation)) {
            return null;
        }

        t.original = { position, anchor, scale, width, rotation };
        t.uniform = uniform === true || uniform === 1;
        t.pos = [position[0] * frame.width, position[1] * frame.height];
        t.anchor = [anchor[0] * frame.width, anchor[1] * frame.height];
        t.sy = scale / 100;
        t.sx = t.uniform ? t.sy : width / 100;
        t.rot = rotation;
        return t;
    }

    function apply(t, q) {
        const a = (t.rot * Math.PI) / 180;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const dx = (q[0] - t.anchor[0]) * t.sx;
        const dy = (q[1] - t.anchor[1]) * t.sy;
        return [t.pos[0] + c * dx - s * dy, t.pos[1] + s * dx + c * dy];
    }

    // True when the transform leaves every point where it is (whatever the values).
    const isIdentity = (t) =>
        !t.keyframed && near(t.sx, 1) && near(t.sy, 1) && near(t.rot % 360, 0) &&
        near(t.pos[0], t.anchor[0], 0.01) && near(t.pos[1], t.anchor[1], 0.01);

    function isDefault(t) {
        const o = t.original;
        return near(o.position[0], 0.5) && near(o.position[1], 0.5) &&
            near(o.anchor[0], 0.5) && near(o.anchor[1], 0.5) &&
            near(o.scale, 100) && near(o.width, 100) && near(o.rotation, 0);
    }

    // The outer transform applied after the inner one, written as the inner one (same anchor).
    // Exact when the outer scale is uniform: rotation and uniform scale commute.
    const fold = (outer, inner) => ({
        pos: apply(outer, inner.pos),
        anchor: inner.anchor,
        sx: inner.sx * outer.sx,
        sy: inner.sy * outer.sx,
        rot: inner.rot + outer.rot,
        uniform: inner.uniform
    });

    async function anyNonZero(component, names) {
        for (const name of names) {
            const param = findParam(component, name);
            if (param && ((await param.isTimeVarying()) || Number(await readValue(param)) !== 0)) {
                return true;
            }
        }
        return false;
    }

    async function anyPinned(component) {
        for (const name of PIN_NAMES) {
            const param = findParam(component, name);
            if (param && (await readValue(param)) === true) {
                return true;
            }
        }
        return false;
    }

    // Why an outer transform cannot be folded away, or "" if it can.
    function foldProblem(outer, blockers) {
        if (isIdentity(outer)) {
            return "";
        }
        if (outer.keyframed) {
            return `${outer.label} is keyframed`;
        }
        if (!near(outer.sx, outer.sy)) {
            return `${outer.label} has non-uniform scale`;
        }
        return blockers || "";
    }

    // A planned write: { param, value (number or [x, y]), isPoint }.
    function planSet(writes, param, value, current) {
        const isPoint = Array.isArray(value);
        const same = isPoint ? near(value[0], current[0]) && near(value[1], current[1]) : near(value, current);
        if (!same) {
            writes.push({ param, value, isPoint });
        }
    }

    function setAction(write) {
        const value = write.isPoint ? new ppro.PointF(write.value[0], write.value[1]) : write.value;
        return write.param.createSetValueAction(write.param.createKeyframe(value), true);
    }

    // Returns { status: "plan" | "flat" | "skip", ... }. "plan" carries the writes and how to check them.
    async function planClip(trackItem, frame) {
        const chain = await trackItem.getComponentChain();
        const count = chain ? chain.getComponentCount() : 0;
        let motion = null;
        let vector = null;
        const layers = [];
        const others = [];

        for (let i = 0; i < count; i++) {
            const component = chain.getComponentAtIndex(i);
            const matchName = await component.getMatchName();
            if (matchName === MOTION) {
                motion = component;
            } else if (matchName === VECTOR) {
                vector = component;
            } else if (LAYER_KINDS[matchName]) {
                layers.push({ component, kind: LAYER_KINDS[matchName] });
            } else if (matchName !== OPACITY) {
                let name = matchName;
                try {
                    name = (await component.getDisplayName()) || matchName;
                } catch (e) {
                    name = matchName;
                }
                others.push(name);
            }
        }

        if (!vector || !motion) {
            return { status: "skip", reason: "not a Premiere graphic" };
        }

        const motionT = await readTransform(motion, MOTION_PARAMS, "Video Motion", frame);
        const vectorT = await readTransform(vector, MOTION_PARAMS, "Vector Motion", frame);
        if (!motionT || !vectorT) {
            return { status: "skip", reason: "could not read Motion / Vector Motion" };
        }

        // Effects and Motion's crop are rendered before Motion's transform: moving it would change them.
        let motionBlockers = "";
        if (await anyNonZero(motion, CROP_NAMES)) {
            motionBlockers = "Video Motion has a crop";
        } else if (others.length) {
            motionBlockers = `the clip has ${others.join(", ")} (rendered before Video Motion)`;
        }

        // Prefer the single layer's Transform, otherwise Vector Motion.
        let target = null;
        let outers = null;
        if (layers.length === 1 && !others.length) {
            const { component, kind } = layers[0];
            const layerT = await readTransform(component, kind === "Text" ? TEXT_PARAMS : SHAPE_PARAMS, `${kind} Transform`, frame);
            let problem;
            if (!layerT) {
                problem = `could not read the ${kind} Transform`;
            } else if (layerT.keyframed) {
                problem = `${kind} Transform is keyframed`;
            } else if (await anyPinned(component)) {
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
            let problem = foldProblem(motionT, motionBlockers);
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
        if (outers.every(isDefault)) {
            return { status: "flat" };
        }

        let result = { pos: target.pos, anchor: target.anchor, sx: target.sx, sy: target.sy, rot: target.rot, uniform: target.uniform };
        for (const outer of outers) {
            if (!isIdentity(outer)) {
                result = fold(outer, result);
            }
        }

        const o = target.original;
        const expected = {
            position: [result.pos[0] / frame.width, result.pos[1] / frame.height],
            rotation: result.rot,
            scale: result.sy * 100,
            width: target.uniform ? null : result.sx * 100
        };
        const writes = [];
        planSet(writes, target.params.position, expected.position, o.position);
        planSet(writes, target.params.rotation, expected.rotation, o.rotation);
        planSet(writes, target.params.scale, expected.scale, o.scale);
        if (expected.width !== null) {
            planSet(writes, target.params.width, expected.width, o.width);
        }

        const restores = [];
        for (const outer of outers) {
            const d = outer.original;
            planSet(writes, outer.params.position, [0.5, 0.5], d.position);
            planSet(writes, outer.params.anchor, [0.5, 0.5], d.anchor);
            planSet(writes, outer.params.scale, 100, d.scale);
            planSet(writes, outer.params.width, 100, d.width);
            planSet(writes, outer.params.rotation, 0, d.rotation);
        }
        // Restoring puts every value of the target and the outer components back.
        for (const t of [target, ...outers]) {
            const d = t.original;
            restores.push(
                { param: t.params.position, value: d.position, isPoint: true },
                { param: t.params.anchor, value: d.anchor, isPoint: true },
                { param: t.params.scale, value: d.scale, isPoint: false },
                { param: t.params.width, value: d.width, isPoint: false },
                { param: t.params.rotation, value: d.rotation, isPoint: false }
            );
        }

        return { status: "plan", target, expected, writes, restores };
    }

    async function targetMatches(plan) {
        const { target, expected } = plan;
        const position = toPoint(await readValue(target.params.position));
        let ok = !!position &&
            near(position[0], expected.position[0], 0.0005) &&
            near(position[1], expected.position[1], 0.0005) &&
            near(await readValue(target.params.rotation), expected.rotation, 0.01) &&
            near(await readValue(target.params.scale), expected.scale, 0.01);
        if (ok && expected.width !== null) {
            ok = near(await readValue(target.params.width), expected.width, 0.01);
        }
        return ok;
    }

    // Video clips selected in the sequence. Graphics have no project item, so none is required.
    async function selectedVideoClips(sequence) {
        const selected = [];
        for (const clip of await ET.trackClips(sequence, true)) {
            let isSelected = false;
            try {
                isSelected = await clip.trackItem.getIsSelected();
            } catch (e) {
                isSelected = false;
            }
            if (isSelected) {
                selected.push(clip);
            }
        }
        return selected;
    }

    ET.graphics = {
        async flattenTransforms() {
            const project = await ET.getProject();
            const sequence = await project.getActiveSequence();
            if (!sequence) {
                return ET.fail("Open a sequence and select its graphic clips first.");
            }
            const clips = await selectedVideoClips(sequence);
            if (!clips.length) {
                return ET.fail("Select one or more graphic (text/shape) clips in the Timeline.");
            }

            const rect = await sequence.getFrameSize();
            const frame = { width: Number(rect.width), height: Number(rect.height) };
            const plans = [];
            const reasons = [];
            let flat = 0;
            let skipped = 0;

            const skip = (name, reason) => {
                skipped++;
                if (reasons.length < MAX_REASONS) {
                    reasons.push(`${name}: ${reason}`);
                }
            };

            for (const clip of clips) {
                let name = "clip";
                try {
                    name = String(await clip.trackItem.getName());
                } catch (e) {
                    name = "clip";
                }
                let outcome;
                try {
                    outcome = await planClip(clip.trackItem, frame);
                } catch (e) {
                    outcome = { status: "skip", reason: (e && e.message) || String(e) };
                }
                if (outcome.status === "plan") {
                    plans.push(Object.assign(outcome, { name }));
                } else if (outcome.status === "flat") {
                    flat++;
                } else {
                    skip(name, outcome.reason);
                }
            }

            if (plans.length) {
                ET.transact(project, "Flatten transforms", () => {
                    const actions = [];
                    plans.forEach((plan) => plan.writes.forEach((write) => actions.push(setAction(write))));
                    return actions;
                });
            }

            // Put back the clips whose target did not take the new values.
            const failed = [];
            for (const plan of plans) {
                if (!(await targetMatches(plan))) {
                    failed.push(plan);
                }
            }
            if (failed.length) {
                ET.transact(project, "Flatten transforms (restore)", () => {
                    const actions = [];
                    failed.forEach((plan) => plan.restores.forEach((write) => actions.push(setAction(write))));
                    return actions;
                });
                failed.forEach((plan) => skip(plan.name, `${plan.target.label} did not accept the new values (out of range?); left unchanged`));
            }

            const counts = {};
            plans.filter((plan) => failed.indexOf(plan) < 0).forEach((plan) => {
                counts[plan.target.label] = (counts[plan.target.label] || 0) + 1;
            });
            const done = plans.length - failed.length;
            const parts = Object.keys(counts).map((label) => `${counts[label]} into ${label}`);

            let msg = done ? `Flattened ${done} clip(s): ${parts.join(", ")}.` : "Nothing flattened.";
            if (flat) {
                msg += ` ${flat} already flat.`;
            }
            if (skipped) {
                msg += `\nSkipped ${skipped}:\n${reasons.join("\n")}${skipped > reasons.length ? "\n..." : ""}`;
                return ET.warn(msg);
            }
            return ET.ok(msg);
        }
    };
})();
