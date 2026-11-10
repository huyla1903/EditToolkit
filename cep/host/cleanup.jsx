/*
@title        Cleanup (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Organizes a Premiere project into standard bins, optionally removes clips that are
              not used in any sequence, or reduces the project to the selected items and what
              they use. Premiere port of MotionToolkit/host/cleanup.jsx.
              With `keepSelection`, the selected items and bins (and everything inside them)
              are not moved or removed; the bins that hold them stay where they are.
              Premiere's scripting API cannot delete a clip directly, so removed items are moved
              into a temporary bin that is then deleted.
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var C = ET.cleanup = {};

    var BIN_SEQUENCES = "01 Sequences";
    var BIN_NESTED = "02 Nested";
    var BIN_FOOTAGE = "Footage";
    var BIN_GENERATED = "Generated";
    var BIN_TEMP = "EditToolkit - removing";

    // Set per run, keyed by P.key(). Protected: selected items and everything inside selected
    // bins; never moved or removed. Kept bins: bins holding protected items; not deleted.
    var protectedKeys = {};
    var keptBinKeys = {};

    C.run = function (reduce, keepSelection, removeUnused) {
        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }

        var selection = P.getSelection();
        if (reduce && selection.length === 0) {
            return U.fail("Select the sequences and clips to keep in the Project panel first.");
        }
        if (keepSelection && selection.length === 0) {
            return U.fail("Select the bins or items to keep in place, or turn off \"Keep selection in place\".");
        }

        var removed = 0;
        var result;

        protectedKeys = {};
        keptBinKeys = {};
        try {
            if (keepSelection) {
                markKept(selection);
            }

            if (reduce) {
                removed += removeItems(itemsOutside(collectDependencies(selection)));
            }

            // Consolidating merges duplicate clips anywhere in the project, so it is skipped
            // when the selection has to stay untouched.
            if (!keepSelection && app.project.consolidateDuplicates) {
                try {
                    app.project.consolidateDuplicates();
                } catch (consolidateErr) {
                }
            }

            if (removeUnused) {
                removed += removeItems(unusedClips());
            }

            result = organize();
        } finally {
            protectedKeys = {};
            keptBinKeys = {};
        }

        var message = (reduce ? "Project reduced and organized." : "Project organized.") +
            " Moved " + result.moved + " item(s)";
        if (removed > 0) {
            message += ", removed " + removed;
        }
        if (result.binsDeleted > 0) {
            message += ", deleted " + result.binsDeleted + " empty bin(s)";
        }
        message += "." + (keepSelection ? " Selection kept in place." : "");

        if (result.failed > 0) {
            return U.warn(message + "\n" + result.failed + " item(s) could not be moved.");
        }
        return U.ok(message);
    };

    function isProtected(item) {
        return protectedKeys[P.key(item)] === true;
    }

    function isKeptBin(item) {
        return isProtected(item) || keptBinKeys[P.key(item)] === true;
    }

    function markKept(selection) {
        var entries = P.walk();
        var parentOf = {};
        var i;

        for (i = 0; i < entries.length; i++) {
            parentOf[P.key(entries[i].item)] = entries[i].parent;
        }

        for (i = 0; i < selection.length; i++) {
            protectedKeys[P.key(selection[i])] = true;
            if (P.isBin(selection[i])) {
                var inside = P.walk(selection[i]);
                for (var j = 0; j < inside.length; j++) {
                    protectedKeys[P.key(inside[j].item)] = true;
                }
            }
        }

        var rootKey = P.key(app.project.rootItem);
        for (var key in protectedKeys) {
            if (protectedKeys.hasOwnProperty(key)) {
                var bin = parentOf[key];
                while (bin && P.key(bin) !== rootKey && !protectedKeys[P.key(bin)]) {
                    keptBinKeys[P.key(bin)] = true;
                    bin = parentOf[P.key(bin)];
                }
            }
        }
    }

    // The selected items, the contents of selected bins and, for sequences, every clip and
    // nested sequence they use (recursively). Keyed by P.key().
    function collectDependencies(selection) {
        var keep = {};

        function add(item) {
            var key = P.key(item);
            var i;

            if (keep[key]) {
                return;
            }
            keep[key] = true;

            if (P.isBin(item)) {
                var inside = P.walk(item);
                for (i = 0; i < inside.length; i++) {
                    add(inside[i].item);
                }
            } else if (P.isSequence(item)) {
                var sequence = P.sequenceForItem(item);
                var sources = sequence ? P.sequenceSources(sequence) : [];
                for (i = 0; i < sources.length; i++) {
                    add(sources[i]);
                }
            }
        }

        for (var s = 0; s < selection.length; s++) {
            add(selection[s]);
        }

        return keep;
    }

    function itemsOutside(keep) {
        var entries = P.walk();
        var result = [];

        for (var i = 0; i < entries.length; i++) {
            var item = entries[i].item;
            if (!P.isBin(item) && !keep[P.key(item)] && !isProtected(item)) {
                result[result.length] = item;
            }
        }

        return result;
    }

    // Clips (footage and generated media, not sequences) that no sequence uses.
    function unusedClips() {
        var used = P.usage();
        var entries = P.walk();
        var result = [];

        for (var i = 0; i < entries.length; i++) {
            var item = entries[i].item;
            var kind = P.kind(item);
            if ((kind === "footage" || kind === "generated") && !used[P.key(item)] && !isProtected(item)) {
                result[result.length] = item;
            }
        }

        return result;
    }

    function removeItems(items) {
        if (items.length === 0) {
            return 0;
        }

        var temp = P.getOrCreateBin(app.project.rootItem, BIN_TEMP);
        var count = 0;

        for (var i = 0; i < items.length; i++) {
            try {
                items[i].moveBin(temp);
                count++;
            } catch (e) {
            }
        }

        temp.deleteBin();
        return count;
    }

    function fileExtension(path) {
        var name = String(path).replace(/^.*[\\\/]/, "");
        var dot = name.lastIndexOf(".");
        return dot > 0 ? name.substring(dot + 1).toLowerCase() : "";
    }

    function organize() {
        var root = app.project.rootItem;
        var standardKeys = {};
        var bins = {};
        var used = P.usage();
        var entries = P.walk();
        var moved = 0;
        var failed = 0;
        var binsDeleted = 0;
        var i;

        // Bins are created on first use, so a project without e.g. generated media gets no empty bin.
        function bin(path) {
            if (!bins[path]) {
                var parts = path.split("/");
                var parent = root;
                for (var p = 0; p < parts.length; p++) {
                    parent = P.getOrCreateBin(parent, parts[p]);
                    standardKeys[P.key(parent)] = true;
                }
                bins[path] = parent;
            }
            return bins[path];
        }

        for (i = 0; i < entries.length; i++) {
            var item = entries[i].item;
            var kind = P.kind(item);
            var target;

            if (kind === "bin" || isProtected(item)) {
                continue;
            }

            if (kind === "sequence") {
                target = bin(used[P.key(item)] ? BIN_NESTED : BIN_SEQUENCES);
            } else if (kind === "footage") {
                var ext = fileExtension(P.mediaPath(item));
                target = bin(ext ? BIN_FOOTAGE + "/" + ext : BIN_FOOTAGE);
            } else {
                target = bin(BIN_GENERATED);
            }

            if (P.key(entries[i].parent) === P.key(target)) {
                continue;
            }

            try {
                item.moveBin(target);
                moved++;
            } catch (moveErr) {
                failed++;
            }
        }

        // Delete bins left empty, deepest first, so a bin of empty bins goes too.
        entries = P.walk();
        for (i = entries.length - 1; i >= 0; i--) {
            var candidate = entries[i].item;
            if (P.isBin(candidate) && !standardKeys[P.key(candidate)] && !isKeptBin(candidate) &&
                    candidate.children.numItems === 0) {
                try {
                    candidate.deleteBin();
                    binsDeleted++;
                } catch (deleteErr) {
                }
            }
        }

        return { moved: moved, failed: failed, binsDeleted: binsDeleted };
    }
})($.global.ET);
