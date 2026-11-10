/*
@title        Find uses (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        The reverse of Premiere's Reveal in Project: lists where the items selected in the
              Project panel are used on the tracks of every sequence, and opens a sequence with
              the playhead on a chosen use and that clip selected. Replacing the clip is then
              done with Premiere's own Alt-drag or Replace With Clip > From Bin, because the
              scripting API cannot change the source of a clip in a sequence.
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var F = ET.usage = {};

    var LIMIT = 500;
    var TICKS_PER_SECOND = 254016000000;

    function pad2(n) {
        return n < 10 ? "0" + n : String(n);
    }

    // Non-drop-frame timecode from ticks, in the sequence's frame rate.
    function timecode(ticks, sequence) {
        var frameTicks = Number(sequence.timebase);
        if (!frameTicks) {
            return String(Math.round(Number(ticks) / TICKS_PER_SECOND * 100) / 100) + "s";
        }
        var fps = Math.round(TICKS_PER_SECOND / frameTicks);
        var frames = Math.round(Number(ticks) / frameTicks);
        var ff = frames % fps;
        var totalSeconds = Math.floor(frames / fps);
        return pad2(Math.floor(totalSeconds / 3600)) + ":" + pad2(Math.floor(totalSeconds / 60) % 60) + ":" +
            pad2(totalSeconds % 60) + ":" + pad2(ff);
    }

    function findSequenceById(id) {
        var list = P.allSequences();
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].sequenceID) === String(id)) {
                return list[i];
            }
        }
        return null;
    }

    // Calls fn(clip, kind, trackIndex, clipIndex) for every clip on the sequence's tracks.
    // kind is "V" or "A"; indexes are 0-based.
    function eachClip(sequence, fn) {
        var groups = [["V", sequence.videoTracks], ["A", sequence.audioTracks]];

        for (var g = 0; g < groups.length; g++) {
            var tracks = groups[g][1];
            for (var t = 0; tracks && t < tracks.numTracks; t++) {
                var clips = tracks[t].clips;
                for (var c = 0; clips && c < clips.numItems; c++) {
                    if (fn(clips[c], groups[g][0], t, c) === false) {
                        return;
                    }
                }
            }
        }
    }

    function clipKey(clip) {
        try {
            return clip.projectItem ? P.key(clip.projectItem) : null;
        } catch (e) {
            return null;
        }
    }

    function isDisabled(clip) {
        try {
            return clip.disabled === true;
        } catch (e) {
            return false;
        }
    }

    function selectedClipItems() {
        var selection = P.getSelection();
        var items = [];
        for (var i = 0; i < selection.length; i++) {
            if (!P.isBin(selection[i])) {
                items[items.length] = selection[i];
            }
        }
        return items;
    }

    function deselectAll(sequence) {
        try {
            var current = sequence.getSelection();
            for (var i = 0; current && i < current.length; i++) {
                current[i].setSelected(false, true);
            }
        } catch (e) {
        }
    }

    function openAndPark(sequence, ticks) {
        app.project.openSequence(sequence.sequenceID);
        var active = app.project.activeSequence || sequence;
        active.setPlayerPosition(String(ticks));
        return active;
    }

    F.find = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var items = selectedClipItems();
        if (items.length === 0) {
            return U.fail("Select one or more clips or sequences in the Project panel first.");
        }

        var wanted = {};
        var names = [];
        for (var i = 0; i < items.length; i++) {
            wanted[P.key(items[i])] = items[i];
            names[names.length] = items[i].name;
        }

        var uses = [];
        var sequenceCount = 0;
        var truncated = false;
        var list = P.allSequences();

        for (var s = 0; s < list.length && !truncated; s++) {
            var sequence = list[s];
            var before = uses.length;

            eachClip(sequence, function (clip, kind, t, c) {
                var key = clipKey(clip);
                if (key === null || !wanted[key]) {
                    return true;
                }
                if (uses.length >= LIMIT) {
                    truncated = true;
                    return false;
                }
                uses[uses.length] = {
                    sequenceId: String(sequence.sequenceID),
                    sequence: String(sequence.name),
                    kind: kind,
                    track: t,
                    index: c,
                    key: key,
                    item: String(wanted[key].name),
                    clip: String(clip.name),
                    ticks: String(clip.start.ticks),
                    timecode: timecode(clip.start.ticks, sequence),
                    disabled: isDisabled(clip)
                };
                return true;
            });

            if (uses.length > before) {
                sequenceCount++;
            }
        }

        var label = items.length === 1 ? "\"" + names[0] + "\"" : items.length + " items";
        if (uses.length === 0) {
            return U.warn(label + " is not used in any sequence.", { uses: [] });
        }

        var message = label + ": " + uses.length + " use(s) in " + sequenceCount + " sequence(s)." +
            (truncated ? " Showing the first " + LIMIT + "." : "") + " Click one to go there.";
        return U.ok(message, { uses: uses });
    };

    // Opens the sequence, parks the playhead on the clip and selects it. The clip is looked up
    // by its position first, then by source and start time, in case the edit changed since Find.
    F.reveal = function (use) {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var sequence = findSequenceById(use.sequenceId);
        if (!sequence) {
            return U.fail("The sequence \"" + use.sequence + "\" no longer exists. Run Find uses again.");
        }

        var target = null;
        try {
            var tracks = use.kind === "A" ? sequence.audioTracks : sequence.videoTracks;
            var candidate = tracks[use.track].clips[use.index];
            if (candidate && clipKey(candidate) === use.key) {
                target = candidate;
            }
        } catch (e) {
        }

        if (!target) {
            var bestDistance = -1;
            eachClip(sequence, function (clip) {
                if (clipKey(clip) === use.key) {
                    var distance = Math.abs(Number(clip.start.ticks) - Number(use.ticks));
                    if (bestDistance < 0 || distance < bestDistance) {
                        bestDistance = distance;
                        target = clip;
                    }
                }
                return true;
            });
        }

        if (!target) {
            return U.fail("\"" + use.item + "\" is no longer used in \"" + use.sequence + "\". Run Find uses again.");
        }

        var active = openAndPark(sequence, target.start.ticks);
        deselectAll(active);
        target.setSelected(true, true);

        return U.ok("\"" + use.sequence + "\" " + use.kind + (use.track + 1) + " at " +
            timecode(target.start.ticks, sequence) + " selected. Alt-drag the replacement onto it, or " +
            "select the replacement in the Project panel and use Replace With Clip > From Bin.");
    };

    // Selects every use of the selected Project items in the active sequence.
    F.selectInActive = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var sequence = app.project.activeSequence;
        if (!sequence) {
            return U.fail("Open a sequence in the Timeline first.");
        }

        var items = selectedClipItems();
        if (items.length === 0) {
            return U.fail("Select one or more clips or sequences in the Project panel first.");
        }

        var wanted = {};
        for (var i = 0; i < items.length; i++) {
            wanted[P.key(items[i])] = true;
        }

        var matches = [];
        eachClip(sequence, function (clip) {
            var key = clipKey(clip);
            if (key !== null && wanted[key]) {
                matches[matches.length] = clip;
            }
            return true;
        });

        if (matches.length === 0) {
            return U.warn("Not used in the active sequence \"" + sequence.name + "\".");
        }

        deselectAll(sequence);
        var first = matches[0];
        for (var m = 0; m < matches.length; m++) {
            matches[m].setSelected(true, true);
            if (Number(matches[m].start.ticks) < Number(first.start.ticks)) {
                first = matches[m];
            }
        }
        sequence.setPlayerPosition(String(first.start.ticks));

        return U.ok("Selected " + matches.length + " clip(s) in \"" + sequence.name + "\".");
    };
})($.global.ET);
