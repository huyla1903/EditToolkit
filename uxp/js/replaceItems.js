/*
@title        Replace clips (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Replace clips (UXP). Relinks the selected duplicate clips to the original's media file.
              Differences from EditToolkit/host/replaceItems.jsx: the UXP API has no Consolidate Duplicates,
              so the relinked duplicates stay in the project (they play the original's media). Run
              Edit > Consolidate Duplicates afterwards to merge them. changeMediaFilePath is not undoable.
*/
(function () {
    "use strict";

    const ET = window.ET;
    let original = null; // { key, name }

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
        }
    };
})();
