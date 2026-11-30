/*
@title        Render (host)
@author       La Gia Huy
@since        2026-11-30
@updated      2026-11-30
@about        Sends sequences to the Adobe Media Encoder queue with app.encoder.encodeSequence:
              - which sequences: selected in the Project panel (else the active one), all, or
                names matching keywords (any/every)
              - output folder (empty = the project's folder) and an AME preset (.epr; empty =
                Adobe's H.264 Match Source - High bitrate system preset)
              - file name from the sequence name or a CSV size map, with an optional prefix
                and a none / timestamp / custom suffix
              - entire sequence or In to Out; optionally starts the AME queue
              An existing file (or a name used twice in one run) gets _v2, _v3, ... so no
              render is overwritten.
              CSV headers: Display name, PX Wide, PX High or PX Height, PIXEL MAP (optional).
              CSV names: DisplayName_WxH, or DisplayName_<pixel map> for sequences named "WxH_in_WxH".
              Premiere port of MotionToolkit/host/render.jsx (naming and CSV logic duplicated).
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var R = ET.render = {};

    var FILENAME_UNSAFE_CHARS = /[\\\/:\*\?"<>\|]/g;
    var WHITESPACE_ONLY = /^\s*$/;

    // ---------------------------------------------------------------- helpers

    function trim(value) {
        return String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "");
    }

    // Replaces characters Windows does not allow in file names, control characters included.
    function stripUnsafe(s, replacement) {
        var text = String(s).replace(FILENAME_UNSAFE_CHARS, replacement);
        var out = "";
        for (var i = 0; i < text.length; i++) {
            out += text.charCodeAt(i) < 32 ? replacement : text.charAt(i);
        }
        return out;
    }

    function sanitizeFilename(s) {
        var sanitized = stripUnsafe(s, "_").replace(/[\s\.]+$/, "");
        return sanitized || "Untitled";
    }

    function normalizePrefix(value) {
        var prefix = stripUnsafe(trim(value), "_");
        if (prefix.length > 0 && !/[ _-]$/.test(prefix)) {
            prefix += "_";
        }
        return prefix;
    }

    function yymmddhhmm(d) {
        function pad(n) {
            return (n < 10 ? "0" : "") + n;
        }
        return String(d.getFullYear()).slice(-2) + pad(d.getMonth() + 1) + pad(d.getDate()) +
            pad(d.getHours()) + pad(d.getMinutes());
    }

    function inArray(value, list) {
        for (var i = 0; i < list.length; i++) {
            if (list[i] === value) {
                return true;
            }
        }
        return false;
    }

    function parseKeywords(text) {
        var out = [];
        var parts = String(text || "").split(/[\r\n,]+/);
        var keyword;
        for (var i = 0; i < parts.length; i++) {
            keyword = trim(parts[i]);
            if (keyword !== "" && !inArray(keyword, out)) {
                out[out.length] = keyword;
            }
        }
        return out;
    }

    function nameMatches(name, keywords, matchAll) {
        var lowerName = String(name).toLowerCase();
        var hit;
        for (var i = 0; i < keywords.length; i++) {
            hit = lowerName.indexOf(String(keywords[i]).toLowerCase()) !== -1;
            if (matchAll && !hit) {
                return false;
            }
            if (!matchAll && hit) {
                return true;
            }
        }
        return matchAll;
    }

    function getUnmatchedKeywords(keywords, sequences) {
        var out = [];
        var found, j;
        for (var i = 0; i < keywords.length; i++) {
            found = false;
            for (j = 0; j < sequences.length; j++) {
                if (nameMatches(sequences[j].name, [keywords[i]], true)) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                out[out.length] = keywords[i];
            }
        }
        return out;
    }

    function projectFolder() {
        var path = app.project && app.project.path ? String(app.project.path) : "";
        if (path === "") {
            return null;
        }
        var file = new File(path);
        return file.exists ? file.parent : null;
    }

    // Sequences for the "selected" source: sequences selected in the Project panel,
    // else the sequence open in the Timeline.
    function selectedSequences() {
        var selection = P.getSelection();
        var out = [];
        var sequence;
        for (var i = 0; i < selection.length; i++) {
            if (P.isSequence(selection[i])) {
                sequence = P.sequenceForItem(selection[i]);
                if (sequence) {
                    out[out.length] = sequence;
                }
            }
        }
        if (out.length === 0 && app.project.activeSequence) {
            out[0] = app.project.activeSequence;
        }
        return out;
    }

    // ---------------------------------------------------------------- CSV size map

    function parseCSVLine(line, delimiter) {
        var result = [];
        var current = "";
        var inQuotes = false;
        var ch;

        for (var i = 0; i < line.length; i++) {
            ch = line.charAt(i);
            if (ch === '"') {
                if (inQuotes && i + 1 < line.length && line.charAt(i + 1) === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (ch === delimiter && !inQuotes) {
                result[result.length] = current;
                current = "";
            } else {
                current += ch;
            }
        }

        result[result.length] = current;
        return result;
    }

    function normalizeHeader(value) {
        var text = String(value || "");
        if (text.charCodeAt(0) === 0xFEFF) {
            text = text.substr(1);
        }
        return trim(text.toLowerCase().replace(/\s+/g, " "));
    }

    function headerIndexLookup(headerRow) {
        var nameIdx = -1;
        var widthIdx = -1;
        var heightIdx = -1;
        var pixelMapIdx = -1;
        var h;

        for (var i = 0; i < headerRow.length; i++) {
            h = normalizeHeader(headerRow[i]);
            if (nameIdx === -1 && (h === "display name" || h === "displayname" || h === "name display")) {
                nameIdx = i;
            } else if (widthIdx === -1 && (h === "px wide" || h === "pxwide" || h === "px width" || h === "width")) {
                widthIdx = i;
            } else if (heightIdx === -1 && (h === "px height" || h === "pxheight" || h === "height" ||
                    h === "px high" || h === "pxhigh" || h === "px heigh" || h === "heigh")) {
                heightIdx = i;
            } else if (pixelMapIdx === -1 && (h === "pixel map" || h === "pixelmap")) {
                pixelMapIdx = i;
            }
        }

        if (nameIdx < 0 || widthIdx < 0 || heightIdx < 0) {
            return null;
        }
        return { name: nameIdx, width: widthIdx, height: heightIdx, pixelMap: pixelMapIdx };
    }

    function getCell(values, index) {
        return index >= 0 && index < values.length ? values[index] : "";
    }

    function toIntSafe(value) {
        var number = parseInt(value, 10);
        return isNaN(number) ? null : number;
    }

    // Returns { map } on success or { error } with a message saying what to fix.
    function buildMapFromCSV(file) {
        var text, lines, delimiter, header, idx, map, cols, width, height, displayName, key, i;

        file.encoding = "UTF-8";
        if (!file.open("r")) {
            return { error: "Could not open the CSV file " + file.fsName + ". Close it in other apps and try again." };
        }
        text = file.read();
        file.close();

        lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
        while (lines.length > 0 && WHITESPACE_ONLY.test(lines[lines.length - 1])) {
            lines.pop();
        }
        if (lines.length < 2) {
            return { error: "The CSV has no data rows. It needs a header row and at least one size row." };
        }

        delimiter = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ";" : ",";
        header = parseCSVLine(lines[0], delimiter);
        idx = headerIndexLookup(header);
        if (!idx) {
            return { error: "The CSV is missing required headers (Display name, PX Wide, PX High or PX Height). " +
                "Found: " + header.join(", ") };
        }

        map = { count: 0, rows: {} };
        for (i = 1; i < lines.length; i++) {
            if (WHITESPACE_ONLY.test(lines[i])) {
                continue;
            }
            cols = parseCSVLine(lines[i], delimiter);
            width = toIntSafe(getCell(cols, idx.width));
            height = toIntSafe(getCell(cols, idx.height));
            displayName = trim(getCell(cols, idx.name));
            if (!width || !height || !displayName) {
                continue;
            }
            key = width + "x" + height;
            if (!map.rows.hasOwnProperty(key)) {
                map.rows[key] = { displayName: displayName, pixelMap: trim(getCell(cols, idx.pixelMap)) };
                map.count++;
            }
        }

        if (map.count === 0) {
            return { error: "No usable rows in the CSV. Each row needs a Display name and whole-number PX Wide and PX High values." };
        }
        return { map: map };
    }

    function cleanDisplayName(value) {
        var text = String(value);
        text = text.replace(/(?:^|[ _\-])\d+\s*[xX]\s*\d+(?=$|[ _\-])/g, "");
        text = text.replace(/\bin\s*\d+\s*[xX]\s*\d+/gi, "");
        text = text.replace(/[ _\-]{2,}/g, " ");
        text = text.replace(/^[ _\-]+|[ _\-]+$/g, "");
        return text || "Untitled";
    }

    function pixelMapNeedsDefault(pixelMap) {
        if (!pixelMap || /^\s*(pixel\s*map)\s*$/i.test(pixelMap)) {
            return true;
        }
        return !/\d+\s*[xX]\s*\d+/.test(pixelMap);
    }

    function csvNameForSequence(sequence, csvMap) {
        var m = /(\d+)\s*[xX]\s*(\d+)\s*_in_\s*(\d+)\s*[xX]\s*(\d+)/.exec(String(sequence.name));
        var key, row, pixelMap;

        if (m) {
            key = parseInt(m[1], 10) + "x" + parseInt(m[2], 10);
            row = csvMap.rows[key] || null;
            pixelMap = row && row.pixelMap ? String(row.pixelMap) : "";
            if (pixelMapNeedsDefault(pixelMap)) {
                pixelMap = key + "_in_" + parseInt(m[3], 10) + "x" + parseInt(m[4], 10) + " pixel map";
            }
            return cleanDisplayName(row && row.displayName ? row.displayName : sequence.name) + "_" +
                trim(pixelMap.replace(/\s+/g, " "));
        }

        key = sequence.frameSizeHorizontal + "x" + sequence.frameSizeVertical;
        row = csvMap.rows[key] || null;
        return cleanDisplayName(row && row.displayName ? row.displayName : sequence.name) + "_" + key;
    }

    // ---------------------------------------------------------------- output paths

    function exportExtension(sequence, presetPath) {
        var ext = "";
        try {
            ext = String(sequence.getExportFileExtension(presetPath) || "");
        } catch (e) {
            ext = "";
        }
        return ext.replace(/^\./, "");
    }

    // { path, name, renamed }: folder/base.ext, or base_v2.ext, _v3, ... when that file exists
    // or was already queued in this run (paths compared case-insensitively, as Windows does).
    function uniqueOutputPath(folder, base, ext, used) {
        var dotExt = ext ? "." + ext : "";
        var name = base + dotExt;
        var path = new File(folder.fsName + "/" + name).fsName;
        var n = 2;
        while (File(path).exists || used[path.toLowerCase()]) {
            name = base + "_v" + n + dotExt;
            path = new File(folder.fsName + "/" + name).fsName;
            n++;
        }
        used[path.toLowerCase()] = true;
        return { path: path, name: name, renamed: n > 2 };
    }

    // ---------------------------------------------------------------- default preset

    // Adobe's H.264 "Match Source - High bitrate" system preset, used when no preset is chosen.
    // It ships with Premiere Pro and Media Encoder in MediaIO/systempresets/<H.264 exporter id>.
    var DEFAULT_PRESET_LABEL = "H.264 Match Source - High bitrate";
    var DEFAULT_PRESET_FILES = [
        "MediaIO/systempresets/4E49434B_48323634/00 - Match Source - High bitrate.epr",
        "MediaIO/systempresets/4E49434B_48323634/Match Source - High bitrate.epr"
    ];

    function addFolder(list, folder) {
        if (folder && folder.exists && !inArray(folder.fsName, list)) {
            list[list.length] = folder.fsName;
        }
    }

    // Install folders to search: the running Premiere Pro first, then every Premiere Pro and
    // Media Encoder folder under Program Files/Adobe, newest name first.
    function installFolders() {
        var out = [];
        var path, adobe, found, names, i;

        try {
            addFolder(out, Folder.appPackage);
        } catch (e1) {
        }
        try {
            path = app.path ? String(app.path) : "";
            if (path !== "") {
                addFolder(out, Folder(path).exists ? Folder(path) : File(path).parent);
            }
        } catch (e2) {
        }

        adobe = new Folder(($.getenv("ProgramFiles") || "C:/Program Files") + "/Adobe");
        found = adobe.exists ? adobe.getFiles(function (f) {
            return f instanceof Folder && /^Adobe (Premiere Pro|Media Encoder)/i.test(decodeURI(f.name));
        }) : [];
        names = [];
        for (i = 0; i < found.length; i++) {
            names[names.length] = found[i].fsName;
        }
        names.sort();
        for (i = names.length - 1; i >= 0; i--) {
            addFolder(out, new Folder(names[i]));
        }
        return out;
    }

    function findDefaultPreset() {
        var folders = installFolders();
        var file, i, j;
        for (i = 0; i < folders.length; i++) {
            for (j = 0; j < DEFAULT_PRESET_FILES.length; j++) {
                file = new File(folders[i] + "/" + DEFAULT_PRESET_FILES[j]);
                if (file.exists) {
                    return file;
                }
            }
        }
        return null;
    }

    // ---------------------------------------------------------------- panel commands

    R.chooseFolder = function (current) {
        var start = current && Folder(current).exists ? Folder(current) : (projectFolder() || Folder.myDocuments);
        var folder = start.selectDlg("Choose the output folder");

        if (!folder) {
            return U.ok("Output folder unchanged.", null);
        }
        return U.ok("Output folder set.", { path: folder.fsName });
    };

    // AME presets are .epr files. User presets live in Documents/Adobe/Adobe Media Encoder/<version>/Presets.
    R.choosePreset = function (current) {
        var ameFolder = new Folder(Folder.myDocuments.fsName + "/Adobe/Adobe Media Encoder");
        var start = current && File(current).exists ? File(current)
            : File((ameFolder.exists ? ameFolder.fsName : Folder.myDocuments.fsName) + "/preset.epr");
        var file = start.openDlg("Choose the Media Encoder preset (.epr)", "Media Encoder presets:*.epr", false);

        if (!file) {
            return U.ok("Preset unchanged.", null);
        }
        return U.ok("Preset set.", { path: file.fsName });
    };

    R.chooseCsv = function (current) {
        var start = current && File(current).exists ? File(current) : File(Folder.myDocuments.fsName + "/sizes.csv");
        var file = start.openDlg("Choose the CSV size map", "CSV files:*.csv", false);

        if (!file) {
            return U.ok("CSV unchanged.", null);
        }
        return U.ok("CSV size map set.", { path: file.fsName });
    };

    // opts: { source: "selected"|"all"|"keywords", keywords, matchAll, folder, preset (.epr path),
    //         nameMode: "name"|"csv", csvPath, prefix, suffixMode: "none"|"timestamp"|"custom",
    //         customSuffix, range: "entire"|"inOut", startQueue }
    R.run = function (opts) {
        var sequences, keywords, unmatched, folder, presetFile, csvMap, csvResult, csvFile, prefix, suffix,
            workArea, used, lines, queued, missingExt, sequence, base, ext, output, jobId, verb, all, i, presetNote;

        if (!P.hasProject()) {
            return U.fail(U.MSG_NO_PROJECT);
        }
        if (!app.encoder || typeof app.encoder.encodeSequence !== "function") {
            return U.fail("This version of Premiere Pro cannot send sequences to Media Encoder by script.");
        }
        opts = opts || {};
        unmatched = [];

        // Sequences
        if (opts.source === "all") {
            sequences = P.allSequences();
            if (sequences.length === 0) {
                return U.fail("The project has no sequences.");
            }
        } else if (opts.source === "keywords") {
            keywords = parseKeywords(opts.keywords);
            if (keywords.length === 0) {
                return U.fail("Type at least one keyword, one per line or comma-separated.");
            }
            sequences = [];
            all = P.allSequences();
            for (i = 0; i < all.length; i++) {
                if (nameMatches(all[i].name, keywords, opts.matchAll === true)) {
                    sequences[sequences.length] = all[i];
                }
            }
            if (sequences.length === 0) {
                return U.fail("No sequence name contains " + (opts.matchAll ? "every" : "any") +
                    " of these keywords: " + keywords.join(", "));
            }
            if (!opts.matchAll) {
                unmatched = getUnmatchedKeywords(keywords, sequences);
            }
        } else {
            sequences = selectedSequences();
            if (sequences.length === 0) {
                return U.fail("Select at least one sequence in the Project panel, or open one in the Timeline.");
            }
        }

        // Preset: empty = Adobe's H.264 Match Source - High bitrate
        presetNote = "";
        if (!opts.preset || WHITESPACE_ONLY.test(opts.preset)) {
            presetFile = findDefaultPreset();
            if (!presetFile) {
                return U.fail("Choose a Media Encoder preset (.epr file). The default " + DEFAULT_PRESET_LABEL +
                    " preset was not found in the Premiere Pro or Media Encoder install folder.");
            }
            presetNote = " with " + DEFAULT_PRESET_LABEL;
        } else {
            presetFile = new File(trim(opts.preset));
            if (!presetFile.exists) {
                return U.fail("The preset file does not exist: " + opts.preset);
            }
        }

        // Output folder
        if (opts.folder && !WHITESPACE_ONLY.test(opts.folder)) {
            folder = new Folder(trim(opts.folder));
            if (!folder.exists) {
                return U.fail("The output folder does not exist: " + opts.folder);
            }
        } else {
            folder = projectFolder();
            if (!folder) {
                return U.fail("Choose an output folder, or save the project to render next to it.");
            }
        }

        // CSV size map
        csvMap = null;
        if (opts.nameMode === "csv") {
            if (!opts.csvPath || WHITESPACE_ONLY.test(opts.csvPath)) {
                return U.fail("Choose the CSV size map, or pick another File name option.");
            }
            csvFile = new File(trim(opts.csvPath));
            if (!csvFile.exists) {
                return U.fail("The CSV file does not exist: " + opts.csvPath);
            }
            csvResult = buildMapFromCSV(csvFile);
            if (csvResult.error) {
                return U.fail(csvResult.error);
            }
            csvMap = csvResult.map;
        }

        prefix = normalizePrefix(opts.prefix);
        suffix = "";
        if (opts.suffixMode === "timestamp") {
            suffix = "_" + yymmddhhmm(new Date());
        } else if (opts.suffixMode === "custom") {
            suffix = stripUnsafe(opts.customSuffix || "", "");
        }

        if (opts.range === "inOut") {
            workArea = app.encoder.ENCODE_IN_TO_OUT !== undefined ? app.encoder.ENCODE_IN_TO_OUT : 1;
        } else {
            workArea = app.encoder.ENCODE_ENTIRE !== undefined ? app.encoder.ENCODE_ENTIRE : 0;
        }

        try {
            app.encoder.launchEncoder();
        } catch (launchErr) {
            return U.fail("Could not start Adobe Media Encoder. Check that it is installed (same version as Premiere Pro).");
        }

        used = {};
        lines = [];
        queued = 0;
        missingExt = [];

        for (i = 0; i < sequences.length; i++) {
            sequence = sequences[i];
            try {
                base = csvMap ? csvNameForSequence(sequence, csvMap) : sequence.name;
                base = prefix + sanitizeFilename(base) + suffix;
                ext = exportExtension(sequence, presetFile.fsName);
                if (!ext) {
                    missingExt[missingExt.length] = sequence.name;
                }
                output = uniqueOutputPath(folder, base, ext, used);
                if (output.renamed) {
                    lines[lines.length] = sequence.name + ": name already taken, queued as " + output.name;
                }

                jobId = app.encoder.encodeSequence(sequence, output.path, presetFile.fsName, workArea, 0);
                if (jobId === undefined || jobId === null || String(jobId) === "") {
                    lines[lines.length] = "Not queued: " + sequence.name + " (Media Encoder returned no job).";
                } else {
                    queued++;
                }
            } catch (errItem) {
                lines[lines.length] = "Not queued: " + sequence.name + ": " + errItem.toString();
            }
        }

        if (missingExt.length > 0) {
            lines[lines.length] = "Could not read the file extension from the preset for: " + missingExt.join(", ") +
                ". Media Encoder may add it, or check the file names.";
        }
        if (unmatched.length > 0) {
            lines[lines.length] = "Keywords that matched no sequence: " + unmatched.join(", ");
        }

        verb = "Sent " + queued + " sequence(s) to Media Encoder" + presetNote;
        if (opts.startQueue && queued > 0) {
            try {
                app.encoder.startBatch();
                verb += " and started the queue";
            } catch (startErr) {
                lines[lines.length] = "Could not start the Media Encoder queue: " + startErr.toString() + ". Start it in Media Encoder.";
            }
        }

        if (queued === 0) {
            return U.fail("No sequence was sent to Media Encoder. " + lines.join(" "));
        }
        if (lines.length > 0) {
            return U.warn(verb + ", with notes (see below).", { lines: lines });
        }
        return U.ok(verb + ", output to " + folder.fsName + ".", { lines: [] });
    };
})($.global.ET);
