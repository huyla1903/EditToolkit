/*
@title        Duplicate sequence (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Duplicate sequence (UXP). Clones the sequence selected in the Project panel (or the active
              one), sets the new frame size and rescales every video clip's Motion > Scale, Scale Width and
              Position (keyframes included) so the original frame covers (max) or fits inside (min) the
              new one. Two undo steps: the clone, then rename + resize + rescale.
              The UXP API has no Auto Reframe, so that button exists only in the CEP version.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const ppro = ET.ppro;
    const MOTION = "AE.ADBE Motion";

    const gcd = (a, b) => (b ? gcd(b, a % b) : a);

    // Renames "AxB" tokens only when they describe the original (its frame size or aspect
    // ratio); appends the new size otherwise. Same rule as the CEP and AE versions.
    function buildDuplicateName(name, oldW, oldH, width, height) {
        const oldAspect = oldW / oldH;
        const d = gcd(width, height);
        const pattern = /([0-9]+)(\s*(?:[xX:]|by|BY|By)\s*)([0-9]+)/g;
        let found = false;

        const result = String(name).replace(pattern, (match, a, sep, b, offset, whole) => {
            if (offset > 0 && /[0-9]/.test(whole.charAt(offset - 1))) {
                return match;
            }
            const na = parseInt(a, 10);
            const nb = parseInt(b, 10);
            if (na === oldW && nb === oldH) {
                found = true;
                return width + sep + height;
            }
            if (na > 0 && nb > 0 && na < 100 && nb < 100 && Math.abs(na / nb - oldAspect) / oldAspect < 0.01) {
                found = true;
                return width / d + sep + height / d;
            }
            return match;
        });

        return found ? result : `${String(name).replace(/[\s_-]+$/, "")} ${width}x${height}`;
    }

    async function getTargetSequence(project) {
        for (const item of await ET.getSelection(project)) {
            const sequence = await ET.sequenceForItem(item);
            if (sequence) {
                return sequence;
            }
        }
        const active = await project.getActiveSequence();
        if (!active) {
            throw new ET.UserError("Select a sequence in the Project panel, or open one in the Timeline.");
        }
        return active;
    }

    async function frameSize(sequence) {
        const rect = await sequence.getFrameSize();
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
    }

    function parseSize(width, height) {
        const w = parseInt(width, 10);
        const h = parseInt(height, 10);
        if (isNaN(w) || isNaN(h) || w < 16 || h < 16 || w > 16384 || h > 16384) {
            throw new ET.UserError("Invalid width/height (allowed range 16-16384).");
        }
        return { width: w, height: h };
    }

    async function findMotion(trackItem) {
        const chain = await trackItem.getComponentChain();
        const count = chain ? chain.getComponentCount() : 0;
        for (let i = 0; i < count; i++) {
            const component = chain.getComponentAtIndex(i);
            if ((await component.getMatchName()) === MOTION) {
                return component;
            }
        }
        return null;
    }

    // Motion params by English name, with the standard index as fallback for localized UIs:
    // 0 Position, 1 Scale, 2 Scale Width.
    function findParam(component, name, fallbackIndex) {
        const count = component.getParamCount();
        for (let i = 0; i < count; i++) {
            const param = component.getParam(i);
            if (param.displayName === name) {
                return param;
            }
        }
        return fallbackIndex < count ? component.getParam(fallbackIndex) : null;
    }

    // Reads a param (static value or every keyframe) and returns the planned writes.
    async function planParam(param, transform, isPoint) {
        if (!param) {
            return [];
        }
        if (param.isTimeVarying()) {
            const writes = [];
            for (const time of param.getKeyframeListAsTickTimes() || []) {
                const keyframe = param.getKeyframePtr(time);
                let interpolation = null;
                try {
                    interpolation = await keyframe.getTemporalInterpolationMode();
                } catch (e) {
                    interpolation = null;
                }
                writes.push({ param, time, value: transform(keyframe.value.value), isPoint, interpolation });
            }
            return writes;
        }
        const start = await param.getStartValue();
        return [{ param, time: null, value: transform(start.value.value), isPoint, interpolation: null }];
    }

    function writeActions(write) {
        const value = write.isPoint ? new ppro.PointF(write.value[0], write.value[1]) : write.value;
        const keyframe = write.param.createKeyframe(value);
        if (write.time === null) {
            return [write.param.createSetValueAction(keyframe, true)];
        }
        keyframe.position = write.time;
        const actions = [write.param.createAddKeyframeAction(keyframe)];
        if (write.interpolation !== null) {
            actions.push(write.param.createSetInterpolationAtKeyframeAction(write.time, write.interpolation, false));
        }
        return actions;
    }

    // Motion > Position is normalized (0..1 of the frame), so offsets from the centre are
    // converted between frame sizes; Scale is a percentage.
    async function planRescale(sequence, oldSize, newSize, factor) {
        const kx = (oldSize.width * factor) / newSize.width;
        const ky = (oldSize.height * factor) / newSize.height;
        const scale = (v) => Number(v) * factor;
        const move = (v) => [0.5 + (v[0] - 0.5) * kx, 0.5 + (v[1] - 0.5) * ky];
        const writes = [];
        let clips = 0;
        let failed = 0;

        for (const clip of await ET.trackClips(sequence, true)) {
            try {
                const motion = await findMotion(clip.trackItem);
                if (!motion) {
                    continue;
                }
                writes.push(...(await planParam(findParam(motion, "Scale", 1), scale, false)));
                writes.push(...(await planParam(findParam(motion, "Scale Width", 2), scale, false)));
                writes.push(...(await planParam(findParam(motion, "Position", 0), move, true)));
                clips++;
            } catch (e) {
                failed++;
            }
        }

        return { writes, clips, failed };
    }

    function sequenceKeys(sequences) {
        return new Set(sequences.map(ET.sequenceKey));
    }

    ET.sequence = {
        async getSelectedSize() {
            const project = await ET.getProject();
            const sequence = await getTargetSequence(project);
            const size = await frameSize(sequence);
            return ET.ok(`"${sequence.name}" is ${size.width}x${size.height}.`, { name: sequence.name, ...size });
        },

        async duplicate(width, height, method) {
            if (method !== "max" && method !== "min") {
                return ET.fail(`Unknown duplicate method: ${method}`);
            }
            const project = await ET.getProject();
            const original = await getTargetSequence(project);
            const newSize = parseSize(width, height);
            const oldSize = await frameSize(original);
            const newName = buildDuplicateName(original.name, oldSize.width, oldSize.height, newSize.width, newSize.height);

            const before = sequenceKeys((await project.getSequences()) || []);
            ET.transact(project, "Duplicate sequence", () => [original.createCloneAction()]);
            const dup = ((await project.getSequences()) || []).find((s) => !before.has(ET.sequenceKey(s)));
            if (!dup) {
                return ET.fail(`Premiere did not create a copy of "${original.name}".`);
            }

            const fx = newSize.width / oldSize.width;
            const fy = newSize.height / oldSize.height;
            const factor = method === "max" ? Math.max(fx, fy) : Math.min(fx, fy);

            const projectItem = await dup.getProjectItem();
            const settings = await dup.getSettings();
            const rect = await settings.getVideoFrameRect();
            rect.width = newSize.width;
            rect.height = newSize.height;
            await settings.setVideoFrameRect(rect);
            const plan = await planRescale(dup, oldSize, newSize, factor);

            ET.transact(project, "Resize duplicated sequence", () => {
                const actions = [projectItem.createSetNameAction(newName), dup.createSetSettingsAction(settings)];
                plan.writes.forEach((write) => actions.push(...writeActions(write)));
                return actions;
            });

            const msg = `Created "${newName}" (${method === "max" ? "cover" : "fit"}, scale x${Math.round(factor * 1000) / 1000}). Clips rescaled: ${plan.clips}`;
            return plan.failed ? ET.warn(`${msg}\n${plan.failed} clip(s) could not be rescaled.`) : ET.ok(msg);
        }
    };
})();
