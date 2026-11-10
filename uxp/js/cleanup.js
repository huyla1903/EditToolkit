/*
@title        Cleanup (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Cleanup (UXP). Same bins and options as EditToolkit/host/cleanup.jsx:
              01 Sequences, 02 Nested, Footage/<extension>, Generated; optional removal of clips no sequence
              uses; Reduce to selection; Keep selection in place.
              Differences from the CEP version:
              - Items are removed directly (FolderItem.createRemoveItemAction), not via a temporary bin.
              - The UXP API has no Consolidate Duplicates, so that step is left out
                (Edit > Consolidate Duplicates in Premiere does it).
              - Undo: removing, creating bins, moving and deleting empty bins are one step each.
*/
(function () {
    "use strict";

    const ET = window.ET;

    const BIN_SEQUENCES = "01 Sequences";
    const BIN_NESTED = "02 Nested";
    const BIN_FOOTAGE = "Footage";
    const BIN_GENERATED = "Generated";

    function fileExtension(path) {
        const name = String(path).replace(/^.*[\\/]/, "");
        const dot = name.lastIndexOf(".");
        return dot > 0 ? name.substring(dot + 1).toLowerCase() : "";
    }

    // Protected: selected items and everything inside selected bins (never moved or removed).
    // Kept bins: bins that hold protected items (not deleted).
    async function markKept(selection, entries, rootKey) {
        const protectedKeys = new Set();
        const keptBins = new Set();
        const parentOf = new Map(entries.map((e) => [e.key, e.parent]));

        for (const item of selection) {
            protectedKeys.add(ET.key(item));
            if (ET.isBin(item)) {
                for (const inside of await ET.walk(ET.asFolder(item))) {
                    protectedKeys.add(inside.key);
                }
            }
        }

        for (const key of protectedKeys) {
            let bin = parentOf.get(key);
            while (bin && ET.key(bin) !== rootKey && !protectedKeys.has(ET.key(bin))) {
                keptBins.add(ET.key(bin));
                bin = parentOf.get(ET.key(bin));
            }
        }

        return { protectedKeys, keptBins };
    }

    // Selected items, contents of selected bins and, for sequences, every clip and nested
    // sequence they use (recursively).
    async function collectDependencies(selection) {
        const keep = new Set();

        const add = async (item) => {
            const key = ET.key(item);
            if (keep.has(key)) {
                return;
            }
            keep.add(key);

            if (ET.isBin(item)) {
                for (const inside of await ET.walk(ET.asFolder(item))) {
                    await add(inside.item);
                }
                return;
            }
            const sequence = await ET.sequenceForItem(item);
            if (sequence) {
                for (const clip of await ET.trackClips(sequence)) {
                    if (clip.projectItem) {
                        await add(clip.projectItem);
                    }
                }
            }
        };

        for (const item of selection) {
            await add(item);
        }
        return keep;
    }

    function removeEntries(project, entries, undoName) {
        return ET.transact(project, undoName, () =>
            entries.map((e) => e.parent.createRemoveItemAction(e.item))
        );
    }

    async function organize(project, root, isProtected, isKeptBin) {
        const entries = await ET.describeAll(await ET.walk(root));
        const used = await ET.usedKeys(project);
        const plan = [];
        const rootNames = new Set();
        const extensions = new Set();

        for (const entry of entries) {
            if (entry.kind === "bin" || isProtected(entry.key)) {
                continue;
            }
            let path;
            if (entry.kind === "sequence") {
                path = used.has(entry.key) ? BIN_NESTED : BIN_SEQUENCES;
            } else if (entry.kind === "footage") {
                const ext = fileExtension(entry.path);
                path = ext ? `${BIN_FOOTAGE}/${ext}` : BIN_FOOTAGE;
                if (ext) {
                    extensions.add(ext);
                }
            } else {
                path = BIN_GENERATED;
            }
            rootNames.add(path.split("/")[0]);
            plan.push({ entry, path });
        }

        // Bins are created on first use, so a project without generated media gets no empty bin.
        const bins = {};
        const standardKeys = new Set();
        if (rootNames.size) {
            const top = await ET.ensureBins(project, root, Array.from(rootNames));
            Object.keys(top).forEach((name) => {
                bins[name] = top[name];
                standardKeys.add(ET.key(top[name]));
            });
        }
        if (extensions.size) {
            const sub = await ET.ensureBins(project, bins[BIN_FOOTAGE], Array.from(extensions));
            Object.keys(sub).forEach((ext) => {
                bins[`${BIN_FOOTAGE}/${ext}`] = sub[ext];
                standardKeys.add(ET.key(sub[ext]));
            });
        }

        const moves = plan.filter((p) => ET.key(p.entry.parent) !== ET.key(bins[p.path]));
        const moved = ET.transact(project, "Organize project", () =>
            moves.map((p) => p.entry.parent.createMoveItemAction(p.entry.item, bins[p.path]))
        );

        // Delete bins that hold nothing but empty bins. Removing the topmost one removes the rest.
        const after = await ET.walk(root);
        const children = new Map();
        after.forEach((e) => {
            const parentKey = ET.key(e.parent);
            if (!children.has(parentKey)) {
                children.set(parentKey, []);
            }
            children.get(parentKey).push(e);
        });

        const removable = new Set();
        for (let i = after.length - 1; i >= 0; i--) {
            const e = after[i];
            if (!ET.isBin(e.item) || standardKeys.has(e.key) || isKeptBin(e.key)) {
                continue;
            }
            const kids = children.get(e.key) || [];
            if (kids.every((kid) => removable.has(kid.key))) {
                removable.add(e.key);
            }
        }
        const topmost = after.filter((e) => removable.has(e.key) && !removable.has(ET.key(e.parent)));
        const binsDeleted = removeEntries(project, topmost, "Delete empty bins");

        return { moved, binsDeleted };
    }

    ET.cleanup = {
        async run(reduce, keepSelection, removeUnused) {
            const project = await ET.getProject();
            const root = await project.getRootItem();
            const rootKey = ET.key(root);
            const selection = await ET.getSelection(project);

            if (reduce && !selection.length) {
                return ET.fail("Select the sequences and clips to keep in the Project panel first.");
            }
            if (keepSelection && !selection.length) {
                return ET.fail('Select the bins or items to keep in place, or turn off "Keep selection in place".');
            }

            let entries = await ET.describeAll(await ET.walk(root));
            const kept = keepSelection
                ? await markKept(selection, entries, rootKey)
                : { protectedKeys: new Set(), keptBins: new Set() };
            const isProtected = (key) => kept.protectedKeys.has(key);
            const isKeptBin = (key) => isProtected(key) || kept.keptBins.has(key);

            let removed = 0;

            if (reduce) {
                const keep = await collectDependencies(selection);
                const outside = entries.filter((e) => e.kind !== "bin" && !keep.has(e.key) && !isProtected(e.key));
                removed += removeEntries(project, outside, "Reduce to selection");
                if (outside.length) {
                    entries = await ET.describeAll(await ET.walk(root));
                }
            }

            if (removeUnused) {
                const used = await ET.usedKeys(project);
                const unused = entries.filter((e) =>
                    (e.kind === "footage" || e.kind === "generated") && !used.has(e.key) && !isProtected(e.key)
                );
                removed += removeEntries(project, unused, "Remove unused clips");
            }

            const result = await organize(project, root, isProtected, isKeptBin);

            let message = `${reduce ? "Project reduced and organized." : "Project organized."} Moved ${result.moved} item(s)`;
            if (removed) {
                message += `, removed ${removed}`;
            }
            if (result.binsDeleted) {
                message += `, deleted ${result.binsDeleted} empty bin(s)`;
            }
            return ET.ok(message + "." + (keepSelection ? " Selection kept in place." : ""));
        }
    };
})();
