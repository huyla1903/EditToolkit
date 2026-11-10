/*
@title        Replace Items (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Points selected duplicate clips at the media of a chosen original clip, then runs
              Consolidate Duplicates so Premiere merges them and updates the sequences.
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
})($.global.ET);
