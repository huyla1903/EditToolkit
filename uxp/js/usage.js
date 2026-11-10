/*
@title        Find uses (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Find uses (UXP). The reverse of Premiere's Reveal in Project: lists where the items selected
              in the Project panel are used, and opens a sequence with the playhead on a chosen use and that
              clip selected. Replacing is then Premiere's own Alt-drag or Replace With Clip > From Bin.
              Same behaviour as EditToolkit/host/usage.jsx.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const ppro = ET.ppro;
    const LIMIT = 500;

    async function selectedItems(project) {
        const items = (await ET.getSelection(project)).filter((item) => !ET.isBin(item));
        if (!items.length) {
            throw new ET.UserError("Select one or more clips or sequences in the Project panel first.");
        }
        return items;
    }

    // Replaces the sequence's track selection with these track items.
    function selectTrackItems(sequence, trackItems) {
        ppro.TrackItemSelection.createEmptySelection((selection) => {
            trackItems.forEach((item) => selection.addItem(item, true));
            sequence.setSelection(selection);
        });
    }

    ET.usage = {
        async find() {
            const project = await ET.getProject();
            const items = await selectedItems(project);
            const wanted = new Map(items.map((item) => [ET.key(item), String(item.name)]));
            const uses = [];
            let sequenceCount = 0;
            let truncated = false;

            for (const sequence of (await project.getSequences()) || []) {
                if (truncated) {
                    break;
                }
                const matches = (await ET.trackClips(sequence)).filter((c) => c.key && wanted.has(c.key));
                if (!matches.length) {
                    continue;
                }
                sequenceCount++;
                const timecode = await ET.timecodeFormatter(sequence);

                for (const clip of matches) {
                    if (uses.length >= LIMIT) {
                        truncated = true;
                        break;
                    }
                    const start = await clip.trackItem.getStartTime();
                    let disabled = false;
                    try {
                        disabled = await clip.trackItem.isDisabled();
                    } catch (e) {
                        disabled = false;
                    }
                    uses.push({
                        sequenceId: ET.sequenceKey(sequence),
                        sequence: String(sequence.name),
                        kind: clip.kind,
                        track: clip.track,
                        index: clip.index,
                        key: clip.key,
                        item: wanted.get(clip.key),
                        clip: String(await clip.trackItem.getName()),
                        ticks: start.ticks,
                        timecode: timecode(start),
                        disabled: !!disabled
                    });
                }
            }

            const label = items.length === 1 ? `"${items[0].name}"` : `${items.length} items`;
            if (!uses.length) {
                return ET.warn(`${label} is not used in any sequence.`, { uses: [] });
            }
            return ET.ok(
                `${label}: ${uses.length} use(s) in ${sequenceCount} sequence(s).` +
                    (truncated ? ` Showing the first ${LIMIT}.` : "") + " Click one to go there.",
                { uses }
            );
        },

        // Looks the clip up by position first, then by source and nearest start time, in case
        // the edit changed since Find.
        async reveal(use) {
            const project = await ET.getProject();
            const sequence = await project.getSequence(ppro.Guid.fromString(use.sequenceId));
            if (!sequence) {
                return ET.fail(`The sequence "${use.sequence}" no longer exists. Run Find uses again.`);
            }

            const clips = (await ET.trackClips(sequence)).filter((c) => c.key === use.key);
            let target = clips.find((c) => c.kind === use.kind && c.track === use.track && c.index === use.index);
            let start = target ? await target.trackItem.getStartTime() : null;

            if (!target) {
                let best = -1;
                for (const clip of clips) {
                    const time = await clip.trackItem.getStartTime();
                    const distance = Math.abs(Number(time.ticks) - Number(use.ticks));
                    if (best < 0 || distance < best) {
                        best = distance;
                        target = clip;
                        start = time;
                    }
                }
            }
            if (!target) {
                return ET.fail(`"${use.item}" is no longer used in "${use.sequence}". Run Find uses again.`);
            }

            await project.openSequence(sequence);
            await sequence.setPlayerPosition(start);
            selectTrackItems(sequence, [target.trackItem]);

            const timecode = await ET.timecodeFormatter(sequence);
            return ET.ok(
                `"${use.sequence}" ${target.kind}${target.track + 1} at ${timecode(start)} selected. ` +
                    "Alt-drag the replacement onto it, or select the replacement in the Project panel " +
                    "and use Replace With Clip > From Bin."
            );
        },

        async selectInActive() {
            const project = await ET.getProject();
            const sequence = await project.getActiveSequence();
            if (!sequence) {
                return ET.fail("Open a sequence in the Timeline first.");
            }
            const wanted = new Set((await selectedItems(project)).map(ET.key));
            const matches = (await ET.trackClips(sequence)).filter((c) => c.key && wanted.has(c.key));
            if (!matches.length) {
                return ET.warn(`Not used in the active sequence "${sequence.name}".`);
            }

            let first = null;
            for (const clip of matches) {
                const time = await clip.trackItem.getStartTime();
                if (!first || Number(time.ticks) < Number(first.ticks)) {
                    first = time;
                }
            }

            selectTrackItems(sequence, matches.map((c) => c.trackItem));
            await sequence.setPlayerPosition(first);
            return ET.ok(`Selected ${matches.length} clip(s) in "${sequence.name}".`);
        }
    };
})();
