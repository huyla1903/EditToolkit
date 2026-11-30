/*
@title        Replace clips (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-30
@about        Replace clips (UXP). Relinks the selected duplicate clips to the original's media file.
              Differences from EditToolkit/host/replaceItems.jsx: the UXP API has no Consolidate Duplicates,
              so the relinked duplicates stay in the project (they play the original's media). Run
              Edit > Consolidate Duplicates afterwards to merge them. changeMediaFilePath is not undoable.
              matchInPoint ("Keep timestamp") sets the In mark of the Project panel item to the in point
              of the clip selected in the Timeline (one undo step), so Premiere's Replace With Clip >
              From Bin swaps it at the same source time and keeps effects and duration.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const C = ET.ppro.Constants;
    let original = null; // { key, name }

    const round = (value, places) => Math.round(value * Math.pow(10, places)) / Math.pow(10, places);

    // The source clips selected in the active sequence: the video clips, or the audio clips when
    // no video is selected (so the linked audio of a video clip is ignored).
    async function selectedTimelineClips(sequence) {
        const video = [];
        const audio = [];
        for (const clip of await ET.trackClips(sequence)) {
            let selected = false;
            try {
                selected = clip.projectItem && (await clip.trackItem.getIsSelected());
            } catch (e) {
                selected = false;
            }
            if (selected) {
                (clip.kind === "A" ? audio : video).push(clip);
            }
        }
        return video.length ? video : audio;
    }

    // In and Out marks of a clip item: video first, then audio for audio-only media.
    async function clipMarks(clip) {
        for (const type of [C.MediaType.VIDEO, C.MediaType.AUDIO]) {
            try {
                return { in: await clip.getInPoint(type), out: await clip.getOutPoint(type) };
            } catch (e) {
                // Try the next media type.
            }
        }
        return null;
    }

    async function findByKey(project, key) {
        const entries = await ET.walk(await project.getRootItem());
        const entry = entries.find((e) => e.key === key);
        return entry ? entry.item : null;
    }

    ET.replaceItems = {
        async setOriginal() {
            const project = await ET.getProject();
            const [item] = await ET.getSelection(project);
            const info = item ? await ET.describe(item) : null;

            if (!info || info.kind !== "footage") {
                original = null;
                return ET.fail("Select a clip with a media file in the Project panel as the original.");
            }

            original = { key: ET.key(item), name: String(item.name) };
            return ET.ok(`Original set to: ${item.name}`, { name: item.name });
        },

        async replaceDuplicates() {
            const project = await ET.getProject();
            const originalItem = original ? await findByKey(project, original.key) : null;
            if (!originalItem) {
                original = null;
                return ET.fail("Set an original clip first.");
            }

            const selection = await ET.getSelection(project);
            if (!selection.length) {
                return ET.fail("Select the duplicate clips to replace in the Project panel.");
            }

            const originalPath = (await ET.describe(originalItem)).path;
            let relinked = 0;
            let skipped = 0;
            const errors = [];

            for (const item of selection) {
                const info = await ET.describe(item);
                if (ET.key(item) === original.key || info.kind !== "footage") {
                    skipped++;
                    continue;
                }
                if (info.path === originalPath) {
                    relinked++;
                    continue;
                }
                const clip = ET.asClip(item);
                try {
                    if (!(await clip.canChangeMediaPath())) {
                        errors.push(`${item.name}: Premiere does not allow relinking this clip.`);
                    } else if (await clip.changeMediaFilePath(originalPath, true)) {
                        relinked++;
                    } else {
                        errors.push(`${item.name}: relink failed.`);
                    }
                } catch (e) {
                    errors.push(`${item.name}: ${e.message || e}`);
                }
            }

            if (!relinked) {
                return ET.fail("No clips were relinked." +
                    (errors.length ? "\n" + errors.join("\n") : " Select clips other than the original."));
            }

            let msg = `Clips relinked to "${original.name}": ${relinked} (not undoable).\n` +
                "To merge them into one clip, run Edit > Consolidate Duplicates.";
            if (skipped) {
                msg += `\nItems skipped (original, sequences, generated media): ${skipped}`;
            }
            if (errors.length) {
                return ET.warn(msg + "\n" + errors.join("\n"));
            }
            return ET.ok(msg);
        },

        // Keep timestamp: sets the In mark of the item selected in the Project panel to the in point
        // of the clip selected in the active sequence. Premiere's Replace With Clip > From Bin (or
        // Alt-drag) starts the new clip at that In mark, so the replacement shows the same source
        // moment and keeps the old clip's effects, keyframes and duration.
        async matchInPoint() {
            const project = await ET.getProject();
            const sequence = await project.getActiveSequence();
            if (!sequence) {
                return ET.fail("Open the sequence in the Timeline and select the clip to replace.");
            }

            const clips = await selectedTimelineClips(sequence);
            if (!clips.length) {
                return ET.fail("Select the clip to replace in the Timeline.");
            }
            if (clips.length > 1) {
                return ET.fail("Select only one clip in the Timeline (its linked audio may stay selected).");
            }

            const items = (await ET.getSelection(project)).filter((item) => !ET.isBin(item));
            if (!items.length) {
                return ET.fail("Select the replacement clip or sequence in the Project panel.");
            }
            if (items.length > 1) {
                return ET.fail("Select only one replacement item in the Project panel.");
            }
            const item = items[0];

            const clip = clips[0];
            if (clip.key === ET.key(item)) {
                return ET.fail("The Project panel selection is the clip already in the Timeline. Select the replacement.");
            }

            const inTime = await clip.trackItem.getInPoint();
            const inSeconds = Number(inTime.seconds);
            const needed = Number((await clip.trackItem.getOutPoint()).seconds) - inSeconds;
            const clipName = String(await clip.trackItem.getName());
            const warnings = [];
            let actual = null;

            const nested = await ET.sequenceForItem(item);
            if (nested) {
                ET.transact(project, "Match In point", () => [nested.createSetInPointAction(inTime)]);
                try {
                    actual = Number((await nested.getInPoint()).seconds);
                } catch (e) {
                    actual = null;
                }
            } else {
                const target = ET.asClip(item);
                if (!target) {
                    return ET.fail(`"${item.name}" has no In mark to set. Select a clip or sequence.`);
                }
                ET.transact(project, "Match In point", () => [target.createSetInPointAction(inTime)]);
                const marks = await clipMarks(target);
                if (marks) {
                    actual = Number(marks.in.seconds);
                    const available = Number(marks.out.seconds) - inSeconds;
                    if (available < needed - 0.001) {
                        warnings.push(`"${item.name}" has only ${Math.max(0, round(available, 2))}s after the In mark; ` +
                            `the clip needs ${round(needed, 2)}s.`);
                    }
                }
            }

            if (actual !== null && Math.abs(actual - inSeconds) > 0.01) {
                warnings.push(`The In mark was set to ${round(actual, 3)}s instead of ${round(inSeconds, 3)}s. ` +
                    "Check it in the Source Monitor.");
            }

            const msg = `In mark of "${item.name}" set to ${round(inSeconds, 3)}s (the in point of "${clipName}"). ` +
                "Now use Replace With Clip > From Bin, or Alt-drag it onto the clip.";
            return warnings.length ? ET.warn(msg + "\n" + warnings.join("\n")) : ET.ok(msg);
        }
    };
})();
