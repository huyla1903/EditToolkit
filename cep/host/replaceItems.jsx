/*
@title        Replace Items (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-30
@about        Points selected duplicate clips at the media of a chosen original clip, then runs
              Consolidate Duplicates so Premiere merges them and updates the sequences.
              matchInPoint ("Keep timestamp") sets the In mark of the Project panel item to the
              in point of the clip selected in the Timeline, so Premiere's Replace With Clip >
              From Bin swaps it at the same source time and keeps effects and duration.
              Premiere port of MotionToolkit/host/replaceItems.jsx. Premiere's scripting API cannot
              swap the source of a clip in a sequence, so relinking is the equivalent; it works
              for clips with a media file, not for sequences or generated media.
              The original is remembered by nodeId, so it stays valid between panel clicks.
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var R = ET.replaceItems = {};

    var originalKey = null;

    function countItems() {
        var entries = P.walk();
        var count = 0;
        for (var i = 0; i < entries.length; i++) {
            if (!P.isBin(entries[i].item)) {
                count++;
            }
        }
        return count;
    }

    R.setOriginal = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var selection = P.getSelection();
        var item = selection.length > 0 ? selection[0] : null;

        if (!item || P.kind(item) !== "footage") {
            originalKey = null;
            return U.fail("Select a clip with a media file in the Project panel as the original.");
        }

        originalKey = P.key(item);
        return U.ok("Original set to: " + item.name, { name: item.name });
    };

    R.replaceDuplicates = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var original = originalKey === null ? null : P.findByKey(originalKey);
        if (!original) {
            originalKey = null;
            return U.fail("Set an original clip first.");
        }

        var selection = P.getSelection();
        if (selection.length === 0) {
            return U.fail("Select the duplicate clips to replace in the Project panel.");
        }

        var originalPath = P.mediaPath(original);
        var relinked = 0;
        var skipped = 0;
        var errors = [];

        for (var i = 0; i < selection.length; i++) {
            var item = selection[i];

            if (P.key(item) === originalKey || P.kind(item) !== "footage") {
                skipped++;
                continue;
            }

            try {
                if (item.canChangeMediaPath && !item.canChangeMediaPath()) {
                    errors[errors.length] = item.name + ": Premiere does not allow relinking this clip.";
                    continue;
                }
                if (P.mediaPath(item) === originalPath || item.changeMediaPath(originalPath, true)) {
                    relinked++;
                } else {
                    errors[errors.length] = item.name + ": relink failed.";
                }
            } catch (e) {
                errors[errors.length] = item.name + ": " + e.toString();
            }
        }

        if (relinked === 0) {
            return U.fail("No clips were relinked." +
                (errors.length ? "\n" + errors.join("\n") : " Select clips other than the original."));
        }

        var before = countItems();
        try {
            app.project.consolidateDuplicates();
        } catch (consolidateErr) {
            errors[errors.length] = "Consolidate Duplicates failed: " + consolidateErr.toString();
        }
        var merged = before - countItems();

        var msg = "Clips relinked to \"" + original.name + "\": " + relinked + "\n" +
            "Duplicates merged: " + merged;
        if (skipped > 0) {
            msg += "\nItems skipped (original, sequences, generated media): " + skipped;
        }
        if (merged < relinked) {
            msg += "\nSome relinked clips were not merged (different in/out or interpretation). " +
                "They now play the original's media.";
        }
        if (errors.length > 0) {
            msg += "\n" + errors.join("\n");
        }

        return (errors.length > 0 || merged < relinked) ? U.warn(msg) : U.ok(msg);
    };

    // The one source clip selected in the active sequence: a video clip, or an audio clip
    // when no video is selected. Linked audio of the same clip is ignored.
    function selectedTimelineClip(sequence) {
        var selection;
        var video = [];
        var audio = [];

        try {
            selection = sequence.getSelection() || [];
        } catch (e) {
            selection = [];
        }

        for (var i = 0; i < selection.length; i++) {
            var clip = selection[i];
            try {
                if (!clip.projectItem) {
                    continue;
                }
            } catch (itemErr) {
                continue;
            }
            if (String(clip.mediaType) === "Audio") {
                audio[audio.length] = clip;
            } else {
                video[video.length] = clip;
            }
        }

        return video.length > 0 ? video : audio;
    }

    // Keep timestamp: sets the In mark of the item selected in the Project panel to the
    // in point of the clip selected in the active sequence. Premiere's Replace With Clip >
    // From Bin (or Alt-drag) starts the new clip at that In mark, so the replacement shows
    // the same source moment and keeps the old clip's effects, keyframes and duration.
    R.matchInPoint = function () {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var sequence = app.project.activeSequence;
        if (!sequence) {
            return U.fail("Open the sequence in the Timeline and select the clip to replace.");
        }

        var clips = selectedTimelineClip(sequence);
        if (clips.length === 0) {
            return U.fail("Select the clip to replace in the Timeline.");
        }
        if (clips.length > 1) {
            return U.fail("Select only one clip in the Timeline (its linked audio may stay selected).");
        }

        var selection = P.getSelection();
        var item = null;
        for (var i = 0; i < selection.length; i++) {
            if (!P.isBin(selection[i])) {
                if (item) {
                    return U.fail("Select only one replacement item in the Project panel.");
                }
                item = selection[i];
            }
        }
        if (!item) {
            return U.fail("Select the replacement clip or sequence in the Project panel.");
        }

        var clip = clips[0];
        if (P.key(clip.projectItem) === P.key(item)) {
            return U.fail("The Project panel selection is the clip already in the Timeline. Select the replacement.");
        }

        var inSeconds = Number(clip.inPoint.seconds);
        var needed = Number(clip.outPoint.seconds) - inSeconds;
        var warnings = [];
        var actual = null;

        if (P.isSequence(item)) {
            var nested = P.sequenceForItem(item);
            if (!nested) {
                return U.fail("Could not find the sequence \"" + item.name + "\".");
            }
            nested.setInPoint(inSeconds);
            try {
                actual = Number(nested.getInPointAsTime().seconds);
            } catch (seqReadErr) {
            }
        } else {
            item.setInPoint(inSeconds, 4);
            try {
                actual = Number(item.getInPoint().seconds);
            } catch (readErr) {
            }
            try {
                var available = Number(item.getOutPoint().seconds) - inSeconds;
                if (available < needed - 0.001) {
                    warnings[warnings.length] = "\"" + item.name + "\" has only " +
                        Math.max(0, Math.round(available * 100) / 100) + "s after the In mark; the clip needs " +
                        Math.round(needed * 100) / 100 + "s.";
                }
            } catch (outErr) {
            }
        }

        if (actual !== null && Math.abs(actual - inSeconds) > 0.01) {
            warnings[warnings.length] = "The In mark was set to " + Math.round(actual * 1000) / 1000 +
                "s instead of " + Math.round(inSeconds * 1000) / 1000 + "s. Check it in the Source Monitor.";
        }

        var msg = "In mark of \"" + item.name + "\" set to " + Math.round(inSeconds * 1000) / 1000 +
            "s (the in point of \"" + clip.name + "\"). Now use Replace With Clip > From Bin, or Alt-drag it onto the clip.";
        if (warnings.length > 0) {
            return U.warn(msg + "\n" + warnings.join("\n"));
        }
        return U.ok(msg);
    };
})($.global.ET);
