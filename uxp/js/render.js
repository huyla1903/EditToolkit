/*
@title        Render (UXP)
@author       La Gia Huy
@since        2026-11-30
@updated      2026-11-30
@about        Render (UXP). Queues sequences in Adobe Media Encoder with EncoderManager.exportSequence
              (QUEUE_TO_AME):
              - which sequences: selected in the Project panel (else the active one), all, or
                names matching keywords (any/every)
              - output folder (empty = the project's folder) and an AME preset (.epr; empty =
                Adobe's H.264 Match Source - High bitrate system preset)
              - file name from the sequence name or a CSV size map, with an optional prefix
                and a none / timestamp / custom suffix
              - entire sequence or In to Out; optionally starts the AME queue
              An existing file (or a name used twice in one run) gets _v2, _v3, ... so no
              render is overwritten. Files are read with require("fs"), which needs the
              localFileSystem "fullAccess" permission in manifest.json.
              Same behaviour as EditToolkit/host/render.jsx (naming and CSV logic duplicated,
              keep both in sync).
*/
(function () {
    "use strict";

    const ET = window.ET;
    const ppro = ET.ppro;
    const uxp = require("uxp");
    const fs = require("fs");
    const os = require("os");

    const IS_WIN = os.platform() === "win32";
    const SEP = IS_WIN ? "\\" : "/";
    const FILENAME_UNSAFE_CHARS = /[\\/:*?"<>|]/g;
    const WHITESPACE_ONLY = /^\s*$/;

    // ---------------------------------------------------------------- helpers

    const trim = (value) => String(value === undefined || value === null ? "" : value).trim();
    const isBlank = (value) => !value || WHITESPACE_ONLY.test(value);

    // Replaces characters Windows does not allow in file names, control characters included.
    function stripUnsafe(s, replacement) {
        return Array.from(String(s).replace(FILENAME_UNSAFE_CHARS, replacement))
            .map((ch) => (ch.charCodeAt(0) < 32 ? replacement : ch))
            .join("");
    }

    function sanitizeFilename(s) {
        return stripUnsafe(s, "_").replace(/[\s.]+$/, "") || "Untitled";
    }

    function normalizePrefix(value) {
        let prefix = stripUnsafe(trim(value), "_");
        if (prefix && !/[ _-]$/.test(prefix)) {
            prefix += "_";
        }
        return prefix;
    }

    function yymmddhhmm(d) {
        const pad = (n) => (n < 10 ? "0" : "") + n;
        return String(d.getFullYear()).slice(-2) + pad(d.getMonth() + 1) + pad(d.getDate()) +
            pad(d.getHours()) + pad(d.getMinutes());
    }

    function parseKeywords(text) {
        const out = [];
        String(text || "").split(/[\r\n,]+/).forEach((part) => {
            const keyword = trim(part);
            if (keyword && out.indexOf(keyword) < 0) {
                out.push(keyword);
            }
        });
        return out;
    }

    function nameMatches(name, keywords, matchAll) {
        const lowerName = String(name).toLowerCase();
        const hit = (keyword) => lowerName.indexOf(String(keyword).toLowerCase()) >= 0;
        return matchAll ? keywords.every(hit) : keywords.some(hit);
    }

    // ---------------------------------------------------------------- file system

    // Native path in this OS's form, without a trailing separator.
    function nativePath(path) {
        let p = trim(path);
        if (IS_WIN) {
            p = p.replace(/\//g, "\\");
        }
        return p.length > 1 ? p.replace(/[\\/]+$/, "") : p;
    }

    const joinPath = (folder, name) => nativePath(folder) + SEP + name;

    function parentFolder(path) {
        const p = nativePath(path);
        const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
        return i > 0 ? p.slice(0, i) : "";
    }

    // fs takes native paths with fullAccess; "file:" URLs are tried too in case a build wants them.
    async function stat(path) {
        for (const candidate of [path, "file:" + path]) {
            try {
                return await fs.lstat(candidate);
            } catch (e) {
                // Try the next form.
            }
        }
        return null;
    }

    async function exists(path) {
        return !!(await stat(path));
    }

    async function isFolder(path) {
        const s = await stat(path);
        return !!s && s.isDirectory();
    }

    async function readText(path) {
        for (const candidate of [path, "file:" + path]) {
            try {
                return String(await fs.readFile(candidate, { encoding: "utf-8" }));
            } catch (e) {
                // Try the next form.
            }
        }
        return null;
    }

    async function listFolder(path) {
        for (const candidate of [path, "file:" + path]) {
            try {
                return (await fs.readdir(candidate)) || [];
            } catch (e) {
                // Try the next form.
            }
        }
        return [];
    }

    // ---------------------------------------------------------------- sequences

    // Sequences selected in the Project panel, else the sequence open in the Timeline.
    async function selectedSequences(project) {
        const out = [];
        for (const item of await ET.getSelection(project)) {
            const sequence = await ET.sequenceForItem(item);
            if (sequence) {
                out.push(sequence);
            }
        }
        if (!out.length) {
            const active = await project.getActiveSequence();
            if (active) {
                out.push(active);
            }
        }
        return out;
    }

    // ---------------------------------------------------------------- CSV size map

    function parseCSVLine(line, delimiter) {
        const result = [];
        let current = "";
        let inQuotes = false;

        for (let i = 0; i < line.length; i++) {
            const ch = line.charAt(i);
            if (ch === '"') {
                if (inQuotes && line.charAt(i + 1) === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (ch === delimiter && !inQuotes) {
                result.push(current);
                current = "";
            } else {
                current += ch;
            }
        }

        result.push(current);
        return result;
    }

    function normalizeHeader(value) {
        return trim(String(value || "").replace(/^\uFEFF/, "").toLowerCase().replace(/\s+/g, " "));
    }

    function headerIndexLookup(headerRow) {
        const idx = { name: -1, width: -1, height: -1, pixelMap: -1 };
        const names = {
            name: ["display name", "displayname", "name display"],
            width: ["px wide", "pxwide", "px width", "width"],
            height: ["px height", "pxheight", "height", "px high", "pxhigh", "px heigh", "heigh"],
            pixelMap: ["pixel map", "pixelmap"]
        };

        headerRow.forEach((cell, i) => {
            const h = normalizeHeader(cell);
            const field = Object.keys(names).find((key) => idx[key] === -1 && names[key].indexOf(h) >= 0);
            if (field) {
                idx[field] = i;
            }
        });

        return idx.name < 0 || idx.width < 0 || idx.height < 0 ? null : idx;
    }

    const getCell = (values, index) => (index >= 0 && index < values.length ? values[index] : "");

    function toIntSafe(value) {
        const number = parseInt(value, 10);
        return isNaN(number) ? null : number;
    }

    // Returns the map, or throws a UserError saying what to fix.
    async function buildMapFromCSV(path) {
        const text = await readText(path);
        if (text === null) {
            throw new ET.UserError(`Could not open the CSV file ${path}. Close it in other apps and try again.`);
        }

        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        while (lines.length && WHITESPACE_ONLY.test(lines[lines.length - 1])) {
            lines.pop();
        }
        if (lines.length < 2) {
            throw new ET.UserError("The CSV has no data rows. It needs a header row and at least one size row.");
        }

        const delimiter = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ";" : ",";
        const header = parseCSVLine(lines[0], delimiter);
        const idx = headerIndexLookup(header);
        if (!idx) {
            throw new ET.UserError("The CSV is missing required headers (Display name, PX Wide, PX High or PX Height). " +
                `Found: ${header.join(", ")}`);
        }

        const rows = {};
        let count = 0;
        for (let i = 1; i < lines.length; i++) {
            if (WHITESPACE_ONLY.test(lines[i])) {
                continue;
            }
            const cols = parseCSVLine(lines[i], delimiter);
            const width = toIntSafe(getCell(cols, idx.width));
            const height = toIntSafe(getCell(cols, idx.height));
            const displayName = trim(getCell(cols, idx.name));
            if (!width || !height || !displayName) {
                continue;
            }
            const key = width + "x" + height;
            if (!Object.prototype.hasOwnProperty.call(rows, key)) {
                rows[key] = { displayName, pixelMap: trim(getCell(cols, idx.pixelMap)) };
                count++;
            }
        }

        if (!count) {
            throw new ET.UserError("No usable rows in the CSV. Each row needs a Display name and whole-number PX Wide and PX High values.");
        }
        return { count, rows };
    }

    function cleanDisplayName(value) {
        const text = String(value)
            .replace(/(?:^|[ _-])\d+\s*[xX]\s*\d+(?=$|[ _-])/g, "")
            .replace(/\bin\s*\d+\s*[xX]\s*\d+/gi, "")
            .replace(/[ _-]{2,}/g, " ")
            .replace(/^[ _-]+|[ _-]+$/g, "");
        return text || "Untitled";
    }

    function pixelMapNeedsDefault(pixelMap) {
        if (!pixelMap || /^\s*(pixel\s*map)\s*$/i.test(pixelMap)) {
            return true;
        }
        return !/\d+\s*[xX]\s*\d+/.test(pixelMap);
    }

    async function csvNameForSequence(sequence, csvMap) {
        const m = /(\d+)\s*[xX]\s*(\d+)\s*_in_\s*(\d+)\s*[xX]\s*(\d+)/.exec(String(sequence.name));

        if (m) {
            const key = parseInt(m[1], 10) + "x" + parseInt(m[2], 10);
            const row = csvMap.rows[key] || null;
            let pixelMap = row && row.pixelMap ? String(row.pixelMap) : "";
            if (pixelMapNeedsDefault(pixelMap)) {
                pixelMap = `${key}_in_${parseInt(m[3], 10)}x${parseInt(m[4], 10)} pixel map`;
            }
            return cleanDisplayName(row && row.displayName ? row.displayName : sequence.name) + "_" +
                trim(pixelMap.replace(/\s+/g, " "));
        }

        const rect = await sequence.getFrameSize();
        const key = Math.round(rect.width) + "x" + Math.round(rect.height);
        const row = csvMap.rows[key] || null;
        return cleanDisplayName(row && row.displayName ? row.displayName : sequence.name) + "_" + key;
    }

    // ---------------------------------------------------------------- output paths

    async function exportExtension(sequence, presetPath) {
        try {
            return String((await ppro.EncoderManager.getExportFileExtension(sequence, presetPath)) || "").replace(/^\./, "");
        } catch (e) {
            return "";
        }
    }

    // { path, name, renamed }: folder/base.ext, or base_v2.ext, _v3, ... when that file exists
    // or was already queued in this run (paths compared case-insensitively, as Windows does).
    async function uniqueOutputPath(folder, base, ext, used) {
        const dotExt = ext ? "." + ext : "";
        let name = base + dotExt;
        let path = joinPath(folder, name);
        let n = 2;
        while (used.has(path.toLowerCase()) || (await exists(path))) {
            name = `${base}_v${n}${dotExt}`;
            path = joinPath(folder, name);
            n++;
        }
        used.add(path.toLowerCase());
        return { path, name, renamed: n > 2 };
    }

    // ---------------------------------------------------------------- default preset

    // Adobe's H.264 "Match Source - High bitrate" system preset, used when no preset is chosen.
    // It ships with Premiere Pro and Media Encoder in MediaIO/systempresets/<H.264 exporter id>.
    const DEFAULT_PRESET_LABEL = "H.264 Match Source - High bitrate";
    const DEFAULT_PRESET_FILES = [
        ["MediaIO", "systempresets", "4E49434B_48323634", "00 - Match Source - High bitrate.epr"],
        ["MediaIO", "systempresets", "4E49434B_48323634", "Match Source - High bitrate.epr"]
    ];

    // Install folders to search: the running Premiere Pro's version first (UXP has no path to the
    // app itself), then every other Premiere Pro and Media Encoder folder, newest name first.
    async function installFolders() {
        const root = IS_WIN ? "C:\\Program Files\\Adobe" : "/Applications";
        const names = (await listFolder(root))
            .map((entry) => String(entry))
            .filter((name) => /^Adobe (Premiere Pro|Media Encoder)/i.test(name))
            .sort()
            .reverse();

        let year = "";
        try {
            const major = parseInt(String(uxp.host.version), 10);
            year = major >= 20 ? String(2000 + major) : "";
        } catch (e) {
            year = "";
        }
        const running = names.filter((name) => /premiere pro/i.test(name) && year && name.indexOf(year) >= 0);
        const ordered = running.concat(names.filter((name) => running.indexOf(name) < 0));

        // On macOS the presets are inside the .app bundle.
        return ordered.map((name) => (IS_WIN ? joinPath(root, name) : joinPath(joinPath(root, name), name + ".app/Contents")));
    }

    async function findDefaultPreset() {
        for (const folder of await installFolders()) {
            for (const parts of DEFAULT_PRESET_FILES) {
                const path = joinPath(folder, parts.join(SEP));
                if (await exists(path)) {
                    return path;
                }
            }
        }
        return null;
    }

    // ---------------------------------------------------------------- panel commands

    const pickedPath = (entry) => (entry && entry.nativePath ? String(entry.nativePath) : "");

    ET.render = {
        async chooseFolder() {
            const path = pickedPath(await uxp.storage.localFileSystem.getFolder());
            return path ? ET.ok("Output folder set.", { path }) : ET.ok("Output folder unchanged.", null);
        },

        // AME presets are .epr files. User presets live in Documents/Adobe/Adobe Media Encoder/<version>/Presets.
        async choosePreset() {
            const path = pickedPath(await uxp.storage.localFileSystem.getFileForOpening({ types: ["epr"] }));
            return path ? ET.ok("Preset set.", { path }) : ET.ok("Preset unchanged.", null);
        },

        async chooseCsv() {
            const path = pickedPath(await uxp.storage.localFileSystem.getFileForOpening({ types: ["csv"] }));
            return path ? ET.ok("CSV size map set.", { path }) : ET.ok("CSV unchanged.", null);
        },

        // opts: { source: "selected"|"all"|"keywords", keywords, matchAll, folder, preset (.epr path),
        //         nameMode: "name"|"csv", csvPath, prefix, suffixMode: "none"|"timestamp"|"custom",
        //         customSuffix, range: "entire"|"inOut", startQueue }
        async run(opts = {}) {
            const project = await ET.getProject();
            const encoder = ppro.EncoderManager && ppro.EncoderManager.getManager();
            if (!encoder || typeof encoder.exportSequence !== "function") {
                return ET.fail("This version of Premiere Pro cannot send sequences to Media Encoder from a plugin.");
            }
            if (encoder.isAMEInstalled === false) {
                return ET.fail("Adobe Media Encoder is not installed. Install it (same version as Premiere Pro) from the Creative Cloud app.");
            }

            // Sequences
            let sequences;
            let unmatched = [];
            if (opts.source === "all" || opts.source === "keywords") {
                const all = (await project.getSequences()) || [];
                if (!all.length) {
                    return ET.fail("The project has no sequences.");
                }
                if (opts.source === "all") {
                    sequences = all;
                } else {
                    const keywords = parseKeywords(opts.keywords);
                    if (!keywords.length) {
                        return ET.fail("Type at least one keyword, one per line or comma-separated.");
                    }
                    sequences = all.filter((s) => nameMatches(s.name, keywords, opts.matchAll === true));
                    if (!sequences.length) {
                        return ET.fail(`No sequence name contains ${opts.matchAll ? "every" : "any"} of these keywords: ${keywords.join(", ")}`);
                    }
                    if (!opts.matchAll) {
                        unmatched = keywords.filter((k) => !sequences.some((s) => nameMatches(s.name, [k], true)));
                    }
                }
            } else {
                sequences = await selectedSequences(project);
                if (!sequences.length) {
                    return ET.fail("Select at least one sequence in the Project panel, or open one in the Timeline.");
                }
            }

            // Preset: empty = Adobe's H.264 Match Source - High bitrate
            let presetPath;
            let presetNote = "";
            if (isBlank(opts.preset)) {
                presetPath = await findDefaultPreset();
                if (!presetPath) {
                    return ET.fail(`Choose a Media Encoder preset (.epr file). The default ${DEFAULT_PRESET_LABEL} ` +
                        "preset was not found in the Premiere Pro or Media Encoder install folder.");
                }
                presetNote = ` with ${DEFAULT_PRESET_LABEL}`;
            } else {
                presetPath = nativePath(opts.preset);
                if (!(await exists(presetPath))) {
                    return ET.fail(`The preset file does not exist: ${opts.preset}`);
                }
            }

            // Output folder
            let folder;
            if (!isBlank(opts.folder)) {
                folder = nativePath(opts.folder);
                if (!(await isFolder(folder))) {
                    return ET.fail(`The output folder does not exist: ${opts.folder}`);
                }
            } else {
                folder = project.path ? parentFolder(String(project.path)) : "";
                if (!folder || !(await isFolder(folder))) {
                    return ET.fail("Choose an output folder, or save the project to render next to it.");
                }
            }

            // CSV size map
            let csvMap = null;
            if (opts.nameMode === "csv") {
                if (isBlank(opts.csvPath)) {
                    return ET.fail("Choose the CSV size map, or pick another File name option.");
                }
                const csvPath = nativePath(opts.csvPath);
                if (!(await exists(csvPath))) {
                    return ET.fail(`The CSV file does not exist: ${opts.csvPath}`);
                }
                csvMap = await buildMapFromCSV(csvPath);
            }

            const prefix = normalizePrefix(opts.prefix);
            let suffix = "";
            if (opts.suffixMode === "timestamp") {
                suffix = "_" + yymmddhhmm(new Date());
            } else if (opts.suffixMode === "custom") {
                suffix = stripUnsafe(opts.customSuffix || "", "");
            }

            // exportFull: true = entire sequence, false = sequence In to Out.
            const exportFull = opts.range !== "inOut";
            const C = ppro.Constants;
            const queueToAme = C && C.ExportType && C.ExportType.QUEUE_TO_AME !== undefined
                ? C.ExportType.QUEUE_TO_AME
                : ppro.EncoderManager.EXPORT_QUEUE_TO_AME;

            try {
                await encoder.launchEncoder();
            } catch (e) {
                return ET.fail("Could not start Adobe Media Encoder. Check that it is installed (same version as Premiere Pro).");
            }

            const used = new Set();
            const lines = [];
            const missingExt = [];
            let queued = 0;

            for (const sequence of sequences) {
                const name = String(sequence.name);
                try {
                    const base = prefix + sanitizeFilename(csvMap ? await csvNameForSequence(sequence, csvMap) : name) + suffix;
                    const ext = await exportExtension(sequence, presetPath);
                    if (!ext) {
                        missingExt.push(name);
                    }
                    const output = await uniqueOutputPath(folder, base, ext, used);
                    if (output.renamed) {
                        lines.push(`${name}: name already taken, queued as ${output.name}`);
                    }

                    if (await encoder.exportSequence(sequence, queueToAme, output.path, presetPath, exportFull)) {
                        queued++;
                    } else {
                        lines.push(`Not queued: ${name} (Media Encoder did not accept the job).`);
                    }
                } catch (e) {
                    lines.push(`Not queued: ${name}: ${(e && e.message) || e}`);
                }
            }

            if (missingExt.length) {
                lines.push(`Could not read the file extension from the preset for: ${missingExt.join(", ")}. ` +
                    "Media Encoder may add it, or check the file names.");
            }
            if (unmatched.length) {
                lines.push(`Keywords that matched no sequence: ${unmatched.join(", ")}`);
            }

            let verb = `Sent ${queued} sequence(s) to Media Encoder${presetNote}`;
            if (opts.startQueue && queued > 0) {
                try {
                    if (await encoder.startBatchEncode()) {
                        verb += " and started the queue";
                    } else {
                        lines.push("Could not start the Media Encoder queue. Start it in Media Encoder.");
                    }
                } catch (e) {
                    lines.push(`Could not start the Media Encoder queue: ${(e && e.message) || e}. Start it in Media Encoder.`);
                }
            }

            if (!queued) {
                return ET.fail("No sequence was sent to Media Encoder. " + lines.join(" "));
            }
            if (lines.length) {
                return ET.warn(verb + ", with notes (see below).", { lines });
            }
            return ET.ok(`${verb}, output to ${folder}.`, { lines: [] });
        }
    };
})();
