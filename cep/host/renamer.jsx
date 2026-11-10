/*
@title        Rename (host)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Batch renames Premiere project items. Combines the rule engine of
              MotionToolkit/host/renamer.jsx (line N of Find pairs with line N of Replace with,
              * and ? are wildcards) with the options of BatchRename_Premiere_v0.1.1.jsx:
              scope (selected items, contents of the selected bins, entire project), item types,
              prefix/suffix, numbering and cleaning illegal file-name characters.
              Every rename is its own undo step (Premiere has no undo groups).
*/

(function (ET) {
    var U = ET.util;
    var P = ET.project;
    var N = ET.renamer = {};

    var PREVIEW_LIMIT = 50;
    var ILLEGAL_NAME_CHARS = /[\\\/:\*\?"<>\|]/g;

    function hasText(value) {
        return U.trim(value) !== "";
    }

    function escapeRegex(text) {
        return String(text).replace(/([\\^$.*+?()[\]{}|])/g, "\\$1");
    }

    function replaceLiteralAll(source, findText, replaceText, matchCase) {
        var src = String(source);
        var find = String(findText);
        var replacement = replaceText === undefined ? "" : String(replaceText);
        var output = "";
        var index = 0;

        if (find === "") {
            return src;
        }

        var compareSource = matchCase ? src : src.toLowerCase();
        var compareFind = matchCase ? find : find.toLowerCase();

        while (index < src.length) {
            if (compareSource.substr(index, find.length) === compareFind) {
                output += replacement;
                index += find.length;
            } else {
                output += src.charAt(index);
                index++;
            }
        }

        return output;
    }

    function wildcardToRegex(pattern, matchCase) {
        var src = String(pattern);
        var regexText = "";

        for (var i = 0; i < src.length; i++) {
            var ch = src.charAt(i);
            if (ch === "*") {
                regexText += "(.*)";
            } else if (ch === "?") {
                regexText += "(.)";
            } else {
                regexText += escapeRegex(ch);
            }
        }

        // A pattern of only "*" is anchored so it replaces the whole name once
        // instead of also matching the empty string at the end.
        if (/^\**$/.test(src)) {
            return new RegExp("^" + regexText + "$", matchCase ? "" : "i");
        }

        return new RegExp(regexText, matchCase ? "g" : "gi");
    }

    function splitLines(text) {
        return String(text).split(/\r\n|\r|\n/);
    }

    // Line N of the find text pairs with line N of the replace text. Empty boxes give no rules.
    function parseRules(findBoxText, replaceBoxText, matchCase) {
        var findLines = splitLines(findBoxText);
        var replaceLines = splitLines(replaceBoxText);
        var lineCount = Math.max(findLines.length, replaceLines.length);
        var rules = [];
        var errors = [];

        for (var i = 0; i < lineCount; i++) {
            var findText = i < findLines.length ? U.trim(findLines[i]) : "";
            var replaceText = i < replaceLines.length ? U.trim(replaceLines[i]) : "";

            if (!hasText(findText)) {
                if (hasText(replaceText)) {
                    errors[errors.length] = "Line " + (i + 1) + " has replace text but no find text.";
                }
                continue;
            }

            var isWildcard = /[\*\?]/.test(findText);

            rules[rules.length] = {
                findText: findText,
                replaceText: replaceText,
                isWildcard: isWildcard,
                matcher: isWildcard ? wildcardToRegex(findText, matchCase) : null
            };
        }

        return { rules: rules, errors: errors };
    }

    function applyRules(name, rules, matchCase) {
        var current = String(name);

        for (var i = 0; i < rules.length; i++) {
            var rule = rules[i];
            if (rule.isWildcard) {
                current = current.replace(rule.matcher, rule.replaceText);
            } else {
                current = replaceLiteralAll(current, rule.findText, rule.replaceText, matchCase);
            }
        }

        return current;
    }

    function cleanName(value) {
        return U.trim(String(value).replace(ILLEGAL_NAME_CHARS, "_").replace(/\s+/g, " "));
    }

    function padNumber(value, width) {
        var text = String(value);
        while (text.length < width) {
            text = "0" + text;
        }
        return text;
    }

    function toPositiveInt(value, fallback) {
        var parsed = parseInt(value, 10);
        return (isNaN(parsed) || parsed < 0) ? fallback : parsed;
    }

    function buildName(oldName, index, rules, opts) {
        var name = applyRules(oldName, rules, opts.matchCase);
        var prefix = opts.prefix;
        var suffix = opts.suffix;

        if (opts.clean) {
            name = cleanName(name);
            prefix = cleanName(prefix);
            suffix = cleanName(suffix);
        }

        name = prefix + name + suffix;
        if (opts.numbering) {
            name += "_" + padNumber(opts.start + index, opts.pad);
        }

        return U.trim(name);
    }

    function matchesType(item, opts) {
        var kind = P.kind(item);
        if (kind === "bin") {
            return opts.bins;
        }
        if (kind === "sequence") {
            return opts.sequences;
        }
        return opts.clips;
    }

    function collectTargets(opts) {
        var source = [];
        var result = [];
        var seen = {};
        var selection;
        var i;
        var j;

        if (opts.scope === "project") {
            var all = P.walk();
            for (i = 0; i < all.length; i++) {
                source[source.length] = all[i].item;
            }
        } else if (opts.scope === "inBins") {
            selection = P.getSelection();
            var binCount = 0;
            for (i = 0; i < selection.length; i++) {
                if (P.isBin(selection[i])) {
                    binCount++;
                    var inside = P.walk(selection[i]);
                    for (j = 0; j < inside.length; j++) {
                        source[source.length] = inside[j].item;
                    }
                }
            }
            if (binCount === 0) {
                return { error: "Select one or more bins in the Project panel first." };
            }
        } else {
            source = P.getSelection();
            if (source.length === 0) {
                return { error: "Select the items to rename in the Project panel first." };
            }
        }

        for (i = 0; i < source.length; i++) {
            var key = P.key(source[i]);
            if (!seen[key] && matchesType(source[i], opts)) {
                seen[key] = true;
                result[result.length] = source[i];
            }
        }

        if (result.length === 0) {
            return { error: "No items match the scope and the Clips / Sequences / Bins filters." };
        }

        return { items: result };
    }

    function normalizeOptions(raw) {
        raw = raw || {};
        return {
            find: String(raw.find || ""),
            replace: String(raw.replace || ""),
            matchCase: raw.matchCase === true,
            scope: String(raw.scope || "selected"),
            clips: raw.clips !== false,
            sequences: raw.sequences !== false,
            bins: raw.bins === true,
            prefix: String(raw.prefix || ""),
            suffix: String(raw.suffix || ""),
            numbering: raw.numbering === true,
            start: toPositiveInt(raw.start, 1),
            pad: Math.min(toPositiveInt(raw.pad, 2), 10),
            clean: raw.clean === true
        };
    }

    // Shared validation for preview and rename. Returns { items, rules, opts } or { error }.
    function prepare(rawOptions) {
        if (!P.hasProject()) {
            return { error: U.MSG_NO_PROJECT };
        }

        var opts = normalizeOptions(rawOptions);
        var parsed = parseRules(opts.find, opts.replace, opts.matchCase);
        if (parsed.errors.length > 0) {
            return { error: "Fix the Find / Replace lines first:\n" + parsed.errors.join("\n") };
        }
        if (parsed.rules.length === 0 && !opts.prefix && !opts.suffix && !opts.numbering && !opts.clean) {
            return { error: "Enter a Find / Replace rule, a prefix or suffix, or turn on numbering." };
        }

        var targets = collectTargets(opts);
        if (targets.error) {
            return targets;
        }

        return { items: targets.items, rules: parsed.rules, opts: opts };
    }

    N.preview = function (rawOptions) {
        var prep = prepare(rawOptions);
        if (prep.error) {
            return U.fail(prep.error);
        }

        var lines = [];
        var changed = 0;
        for (var i = 0; i < prep.items.length; i++) {
            var oldName = String(prep.items[i].name);
            var newName = buildName(oldName, i, prep.rules, prep.opts);
            if (newName !== oldName) {
                changed++;
            }
            if (i < PREVIEW_LIMIT) {
                lines[lines.length] = (newName === oldName ? "  " : "* ") + oldName + "  ->  " +
                    (hasText(newName) ? newName : "(blank, skipped)");
            }
        }
        if (prep.items.length > PREVIEW_LIMIT) {
            lines[lines.length] = "... (" + (prep.items.length - PREVIEW_LIMIT) + " more)";
        }

        return U.ok(changed + " of " + prep.items.length + " item(s) will be renamed.", { lines: lines });
    };

    N.rename = function (rawOptions) {
        var prep = prepare(rawOptions);
        if (prep.error) {
            return U.fail(prep.error);
        }

        var renamedCount = 0;
        var errors = [];

        for (var i = 0; i < prep.items.length; i++) {
            var item = prep.items[i];
            var oldName = String(item.name);
            var newName = buildName(oldName, i, prep.rules, prep.opts);

            if (!hasText(newName)) {
                errors[errors.length] = oldName + ": result would be blank.";
                continue;
            }

            if (newName !== oldName) {
                try {
                    item.name = newName;
                    renamedCount++;
                } catch (renameErr) {
                    errors[errors.length] = oldName + ": " + renameErr.toString();
                }
            }
        }

        var message = "Renamed " + renamedCount + " item(s).";
        if (errors.length > 0) {
            return U.warn(message + "\nSome items could not be renamed:\n" + errors.join("\n"));
        }

        return U.ok(message);
    };
})($.global.ET);
