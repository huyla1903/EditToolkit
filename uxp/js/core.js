/*
@title        EditToolkit UXP core
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        EditToolkit (UXP) core: result objects, transactions and Premiere project helpers shared by
              the tool modules. Same role as EditToolkit/host/util.jsx + project.jsx in the CEP version,
              rewritten for the asynchronous UXP Premiere API (require("premierepro")).

              API notes (from @adobe/premierepro type definitions):
              - Most getters return Promises; create*Action() calls are synchronous and only take effect
                when added to project.executeTransaction(), which is one undo step.
              - Actions are created inside project.lockedAccess(), as Adobe recommends.
              - Project items have getId(); folders need FolderItem.cast(), clips ClipProjectItem.cast().
*/
(function () {
    "use strict";

    const ppro = require("premierepro");
    const C = ppro.Constants;
    const ET = (window.ET = window.ET || {});

    const TYPE_BIN = C && C.ProjectItemType ? C.ProjectItemType.BIN : ppro.ProjectItem.TYPE_BIN;
    const TYPE_ROOT = C && C.ProjectItemType ? C.ProjectItemType.ROOT : ppro.ProjectItem.TYPE_ROOT;
    const TRACK_ITEM_CLIP = C && C.TrackItemType ? C.TrackItemType.CLIP : 1;

    ET.ppro = ppro;
    ET.MSG_NO_PROJECT = "Please open a project first.";

    // Thrown for problems the user can fix; main.js shows the message as a failed result.
    class UserError extends Error {}
    ET.UserError = UserError;

    ET.ok = (message, data = null) => ({ ok: true, message, data });
    ET.warn = (message, data = null) => ({ ok: true, warn: true, message, data });
    ET.fail = (message) => ({ ok: false, message, data: null });

    ET.getProject = async () => {
        const project = await ppro.Project.getActiveProject();
        if (!project) {
            throw new UserError(ET.MSG_NO_PROJECT);
        }
        return project;
    };

    // Runs build() inside lockedAccess and commits the actions it returns as one undo step.
    // build must be synchronous. Returns the number of actions committed.
    ET.transact = (project, undoName, build) => {
        let count = 0;
        let committed = true;
        let error = null;

        project.lockedAccess(() => {
            try {
                const actions = (build() || []).filter(Boolean);
                count = actions.length;
                if (count === 0) {
                    return;
                }
                committed = project.executeTransaction((compound) => {
                    actions.forEach((action) => compound.addAction(action));
                }, undoName);
            } catch (e) {
                error = e;
            }
        });

        if (error) {
            throw error;
        }
        if (!committed) {
            throw new Error(`Premiere did not apply "${undoName}".`);
        }
        return count;
    };

    // ------------------------------------------------------------ project items

    ET.key = (item) => String(item.getId());

    ET.isBin = (item) => !!item && (item.type === TYPE_BIN || item.type === TYPE_ROOT);

    ET.asFolder = (item) => ppro.FolderItem.cast(item);

    ET.asClip = (item) => {
        try {
            return ppro.ClipProjectItem.cast(item) || null;
        } catch (e) {
            return null;
        }
    };

    // { kind, path }: kind is "bin", "sequence", "footage" (has a media file) or "generated"
    // (titles, mattes, adjustment layers, bars and tone, ...).
    ET.describe = async (item) => {
        if (ET.isBin(item)) {
            return { kind: "bin", path: "" };
        }
        const clip = ET.asClip(item);
        if (!clip) {
            return { kind: "generated", path: "" };
        }
        try {
            if (await clip.isSequence()) {
                return { kind: "sequence", path: "" };
            }
        } catch (e) {
            // Not a clip that can be a sequence.
        }
        let path = "";
        try {
            path = String((await clip.getMediaFilePath()) || "");
        } catch (e) {
            path = "";
        }
        return { kind: path ? "footage" : "generated", path };
    };

    // Adds kind and path to every entry (in parallel).
    ET.describeAll = async (entries) => {
        const infos = await Promise.all(entries.map((entry) => ET.describe(entry.item)));
        entries.forEach((entry, i) => Object.assign(entry, infos[i]));
        return entries;
    };

    // Every item below `folder`, depth first: { item, parent (FolderItem), key }.
    ET.walk = async (folder) => {
        const entries = [];
        const visit = async (bin) => {
            const children = (await bin.getItems()) || [];
            for (const child of children) {
                if (!child) {
                    continue;
                }
                entries.push({ item: child, parent: bin, key: ET.key(child) });
                if (ET.isBin(child)) {
                    await visit(ET.asFolder(child));
                }
            }
        };
        await visit(folder);
        return entries;
    };

    // Items selected in the Project panel, without duplicates.
    ET.getSelection = async (project) => {
        const selection = await ppro.ProjectUtils.getSelection(project);
        const items = selection ? (await selection.getItems()) || [] : [];
        const seen = new Set();
        return items.filter((item) => {
            const key = item && ET.key(item);
            if (!key || seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    };

    // Returns the child bins of `parent` with these names, creating the missing ones in one step.
    ET.ensureBins = async (project, parent, names) => {
        const find = async () => {
            const found = {};
            for (const child of (await parent.getItems()) || []) {
                if (ET.isBin(child) && names.indexOf(child.name) >= 0 && !found[child.name]) {
                    found[child.name] = ET.asFolder(child);
                }
            }
            return found;
        };

        let bins = await find();
        const missing = names.filter((name) => !bins[name]);
        if (missing.length) {
            ET.transact(project, "Create bins", () => missing.map((name) => parent.createBinAction(name, false)));
            bins = await find();
        }
        const stillMissing = names.filter((name) => !bins[name]);
        if (stillMissing.length) {
            throw new Error(`Could not create the bin(s): ${stillMissing.join(", ")}.`);
        }
        return bins;
    };

    // ------------------------------------------------------------ sequences and tracks

    ET.sequenceKey = (sequence) => String(sequence.guid.toString());

    ET.sequenceForItem = async (item) => {
        const clip = ET.asClip(item);
        if (!clip) {
            return null;
        }
        try {
            return (await clip.isSequence()) ? await clip.getSequence() : null;
        } catch (e) {
            return null;
        }
    };

    // Every clip on the video and audio tracks:
    // { trackItem, projectItem, key, kind ("V"/"A"), track, index } with 0-based track/index.
    ET.trackClips = async (sequence, videoOnly = false) => {
        const result = [];
        const groups = [["V", () => sequence.getVideoTrackCount(), (i) => sequence.getVideoTrack(i)]];
        if (!videoOnly) {
            groups.push(["A", () => sequence.getAudioTrackCount(), (i) => sequence.getAudioTrack(i)]);
        }

        for (const [kind, getCount, getTrack] of groups) {
            const count = await getCount();
            for (let t = 0; t < count; t++) {
                const track = await getTrack(t);
                const items = (await track.getTrackItems(TRACK_ITEM_CLIP, false)) || [];
                for (let c = 0; c < items.length; c++) {
                    let projectItem = null;
                    try {
                        projectItem = await items[c].getProjectItem();
                    } catch (e) {
                        projectItem = null;
                    }
                    result.push({
                        trackItem: items[c],
                        projectItem,
                        key: projectItem ? ET.key(projectItem) : null,
                        kind,
                        track: t,
                        index: c
                    });
                }
            }
        }

        return result;
    };

    // Keys of the items used on a track of any sequence.
    // Clips used only inside a merged clip are not seen by the API.
    ET.usedKeys = async (project) => {
        const used = new Set();
        for (const sequence of (await project.getSequences()) || []) {
            for (const clip of await ET.trackClips(sequence)) {
                if (clip.key) {
                    used.add(clip.key);
                }
            }
        }
        return used;
    };

    // Timecode in the sequence's own display format (drop-frame aware).
    ET.timecodeFormatter = async (sequence) => {
        try {
            const settings = await sequence.getSettings();
            const rate = settings.getVideoFrameRate();
            const display = await sequence.getSequenceVideoTimeDisplayFormat();
            return (time) => ppro.TickTime.timeToTimecode(time, rate, display);
        } catch (e) {
            return (time) => `${Math.round(time.seconds * 100) / 100}s`;
        }
    };
})();
