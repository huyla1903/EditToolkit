/*
@title        EditToolkit project helpers
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Premiere project-tree helpers shared by the tool modules: walking bins,
              item kinds, Project panel selection, sequence lookups and clip usage.
              Premiere collections are 0-based (bin.children[i], i < numItems).
              Project items have no parent property, so walk() records each item's bin.
*/

(function (ET) {
    var P = ET.project = {};

    var TYPE_BIN = (typeof ProjectItemType !== "undefined") ? ProjectItemType.BIN : 2;
    var TYPE_ROOT = (typeof ProjectItemType !== "undefined") ? ProjectItemType.ROOT : 3;

    P.hasProject = function () {
        return !!(app.project && app.project.rootItem);
    };

    P.isBin = function (item) {
        return !!item && (item.type === TYPE_BIN || item.type === TYPE_ROOT);
    };

    P.isSequence = function (item) {
        try {
            return !!item && !P.isBin(item) && item.isSequence();
        } catch (e) {
            return false;
        }
    };

    P.mediaPath = function (item) {
        try {
            return item.getMediaPath ? String(item.getMediaPath() || "") : "";
        } catch (e) {
            return "";
        }
    };

    // "bin", "sequence", "footage" (has a media file) or "generated" (titles, mattes,
    // adjustment layers, bars and tone, ...).
    P.kind = function (item) {
        if (P.isBin(item)) {
            return "bin";
        }
        if (P.isSequence(item)) {
            return "sequence";
        }
        return P.mediaPath(item) !== "" ? "footage" : "generated";
    };

    P.key = function (item) {
        return String(item.nodeId);
    };

    // Every item below `root` (default: the project root), depth first.
    // Each entry is { item, parent } where parent is the bin that holds the item.
    P.walk = function (root) {
        var entries = [];

        function visit(bin) {
            if (!bin.children) {
                return;
            }
            for (var i = 0; i < bin.children.numItems; i++) {
                var child = bin.children[i];
                if (!child) {
                    continue;
                }
                entries[entries.length] = { item: child, parent: bin };
                if (P.isBin(child)) {
                    visit(child);
                }
            }
        }

        visit(root || app.project.rootItem);
        return entries;
    };

    P.findByKey = function (key) {
        var entries = P.walk();
        for (var i = 0; i < entries.length; i++) {
            if (P.key(entries[i].item) === key) {
                return entries[i].item;
            }
        }
        return null;
    };

    // Items selected in the Project panel, without duplicates.
    P.getSelection = function () {
        var raw = [];
        var result = [];
        var seen = {};
        var i;

        try {
            if (app.getCurrentProjectViewSelection) {
                raw = app.getCurrentProjectViewSelection() || [];
            }
        } catch (e) {
            raw = [];
        }

        if (!raw.length) {
            try {
                var ids = app.getProjectViewIDs ? app.getProjectViewIDs() : [];
                for (i = 0; ids && i < ids.length; i++) {
                    var viewSel = app.getProjectViewSelection(ids[i]);
                    for (var j = 0; viewSel && j < viewSel.length; j++) {
                        raw[raw.length] = viewSel[j];
                    }
                }
            } catch (viewErr) {
            }
        }

        for (i = 0; i < raw.length; i++) {
            if (raw[i] && !seen[P.key(raw[i])]) {
                seen[P.key(raw[i])] = true;
                result[result.length] = raw[i];
            }
        }

        return result;
    };

    P.allSequences = function () {
        var result = [];
        var list = app.project.sequences;
        for (var i = 0; list && i < list.numSequences; i++) {
            result[result.length] = list[i];
        }
        return result;
    };

    P.sequenceForItem = function (item) {
        var key = P.key(item);
        var list = P.allSequences();
        for (var i = 0; i < list.length; i++) {
            try {
                if (P.key(list[i].projectItem) === key) {
                    return list[i];
                }
            } catch (e) {
            }
        }
        return null;
    };

    // Project items placed on any video or audio track of the sequence.
    P.sequenceSources = function (sequence) {
        var result = [];
        var groups = [sequence.videoTracks, sequence.audioTracks];

        for (var g = 0; g < groups.length; g++) {
            var tracks = groups[g];
            for (var t = 0; tracks && t < tracks.numTracks; t++) {
                var clips = tracks[t].clips;
                for (var c = 0; clips && c < clips.numItems; c++) {
                    try {
                        if (clips[c].projectItem) {
                            result[result.length] = clips[c].projectItem;
                        }
                    } catch (e) {
                    }
                }
            }
        }

        return result;
    };

    // Which items are used on a track of any sequence, keyed by P.key().
    // Clips used only inside a merged clip are not seen by the scripting API.
    P.usage = function () {
        var used = {};
        var list = P.allSequences();

        for (var i = 0; i < list.length; i++) {
            var sources = P.sequenceSources(list[i]);
            for (var j = 0; j < sources.length; j++) {
                used[P.key(sources[j])] = true;
            }
        }

        return used;
    };

    // Returns the child bin of `parent` named `name`, creating it when missing.
    P.getOrCreateBin = function (parent, name) {
        var i;

        for (i = 0; i < parent.children.numItems; i++) {
            if (P.isBin(parent.children[i]) && parent.children[i].name === name) {
                return parent.children[i];
            }
        }

        var created = parent.createBin(name);
        if (created && P.isBin(created)) {
            return created;
        }

        // Older versions do not return the new bin.
        for (i = 0; i < parent.children.numItems; i++) {
            if (P.isBin(parent.children[i]) && parent.children[i].name === name) {
                return parent.children[i];
            }
        }

        throw new Error("Could not create the bin \"" + name + "\".");
    };
})($.global.ET);
