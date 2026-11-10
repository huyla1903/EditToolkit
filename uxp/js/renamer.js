/*
@title        Rename (UXP)
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Rename (UXP). Same rules as EditToolkit/host/renamer.jsx: line N of Find pairs with line N of
              Replace with, * and ? are wildcards; then optional file-name cleaning, prefix/suffix and
              _01-style numbering. Scope: selected items, contents of the selected bins, or the project.
              All renames are one transaction, so one Undo reverts them.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const PREVIEW_LIMIT = 50;
    const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/g;

    const trim = (value) => String(value).replace(/^\s+|\s+$/g, "");
    const hasText = (value) => trim(value) !== "";
    const escapeRegex = (text) => String(text).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

    function replaceLiteralAll(source, find, replacement, matchCase) {
        if (!find) {
            return source;
        }
        const flags = matchCase ? "g" : "gi";
        return String(source).replace(new RegExp(escapeRegex(find), flags), () => replacement);
    }

    function wildcardToRegex(pattern, matchCase) {
        const body = String(pattern)
            .split("")
            .map((ch) => (ch === "*" ? "(.*)" : ch === "?" ? "(.)" : escapeRegex(ch)))
            .join("");
        // A pattern of only "*" replaces the whole name once instead of also matching
        // the empty string at the end.
        if (/^\**$/.test(pattern)) {
            return new RegExp(`^${body}$`, matchCase ? "" : "i");
        }
        return new RegExp(body, matchCase ? "g" : "gi");
    }

    function parseRules(findText, replaceText, matchCase) {
        const findLines = String(findText).split(/\r\n|\r|\n/);
        const replaceLines = String(replaceText).split(/\r\n|\r|\n/);
        const lineCount = Math.max(findLines.length, replaceLines.length);
        const rules = [];
        const errors = [];

        for (let i = 0; i < lineCount; i++) {
            const find = trim(findLines[i] || "");
            const replace = trim(replaceLines[i] || "");
            if (!hasText(find)) {
                if (hasText(replace)) {
                    errors.push(`Line ${i + 1} has replace text but no find text.`);
                }
                continue;
            }
            const isWildcard = /[*?]/.test(find);
            rules.push({
                find,
                replace,
                isWildcard,
                matcher: isWildcard ? wildcardToRegex(find, matchCase) : null
            });
        }

        return { rules, errors };
    }

    function applyRules(name, rules, matchCase) {
        return rules.reduce(
            (current, rule) =>
                rule.isWildcard
                    ? current.replace(rule.matcher, rule.replace)
                    : replaceLiteralAll(current, rule.find, rule.replace, matchCase),
            String(name)
        );
    }

    const cleanName = (value) => trim(String(value).replace(ILLEGAL_NAME_CHARS, "_").replace(/\s+/g, " "));

    function buildName(oldName, index, rules, opts) {
        let name = applyRules(oldName, rules, opts.matchCase);
        let prefix = opts.prefix;
        let suffix = opts.suffix;
        if (opts.clean) {
            name = cleanName(name);
            prefix = cleanName(prefix);
            suffix = cleanName(suffix);
        }
        name = prefix + name + suffix;
        if (opts.numbering) {
            name += "_" + String(opts.start + index).padStart(opts.pad, "0");
        }
        return trim(name);
    }

    function toInt(value, fallback) {
        const parsed = parseInt(value, 10);
        return isNaN(parsed) || parsed < 0 ? fallback : parsed;
    }

    function normalizeOptions(raw = {}) {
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
            start: toInt(raw.start, 1),
            pad: Math.max(1, Math.min(toInt(raw.pad, 2), 10)),
            clean: raw.clean === true
        };
    }

    async function collectTargets(project, opts) {
        let source = [];

        if (opts.scope === "project") {
            source = (await ET.walk(await project.getRootItem())).map((e) => e.item);
        } else if (opts.scope === "inBins") {
            const bins = (await ET.getSelection(project)).filter(ET.isBin);
            if (bins.length === 0) {
                throw new ET.UserError("Select one or more bins in the Project panel first.");
            }
            for (const bin of bins) {
                source = source.concat((await ET.walk(ET.asFolder(bin))).map((e) => e.item));
            }
        } else {
            source = await ET.getSelection(project);
            if (source.length === 0) {
                throw new ET.UserError("Select the items to rename in the Project panel first.");
            }
        }

        const seen = new Set();
        const unique = source.filter((item) => {
            const key = ET.key(item);
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });

        const infos = await Promise.all(unique.map((item) => ET.describe(item)));
        const targets = unique.filter((item, i) => {
            const kind = infos[i].kind;
            return kind === "bin" ? opts.bins : kind === "sequence" ? opts.sequences : opts.clips;
        });

        if (targets.length === 0) {
            throw new ET.UserError("No items match the scope and the Clips / Sequences / Bins filters.");
        }
        return targets;
    }

    async function prepare(rawOptions) {
        const project = await ET.getProject();
        const opts = normalizeOptions(rawOptions);
        const parsed = parseRules(opts.find, opts.replace, opts.matchCase);

        if (parsed.errors.length) {
            throw new ET.UserError("Fix the Find / Replace lines first:\n" + parsed.errors.join("\n"));
        }
        if (!parsed.rules.length && !opts.prefix && !opts.suffix && !opts.numbering && !opts.clean) {
            throw new ET.UserError("Enter a Find / Replace rule, a prefix or suffix, or turn on numbering.");
        }

        const items = await collectTargets(project, opts);
        const changes = items.map((item, i) => {
            const oldName = String(item.name);
            return { item, oldName, newName: buildName(oldName, i, parsed.rules, opts) };
        });
        return { project, changes };
    }

    ET.renamer = {
        async preview(rawOptions) {
            const { changes } = await prepare(rawOptions);
            const changed = changes.filter((c) => c.newName !== c.oldName).length;
            const lines = changes.slice(0, PREVIEW_LIMIT).map((c) =>
                `${c.newName === c.oldName ? "  " : "* "}${c.oldName}  ->  ${hasText(c.newName) ? c.newName : "(blank, skipped)"}`
            );
            if (changes.length > PREVIEW_LIMIT) {
                lines.push(`... (${changes.length - PREVIEW_LIMIT} more)`);
            }
            return ET.ok(`${changed} of ${changes.length} item(s) will be renamed.`, { lines });
        },

        async rename(rawOptions) {
            const { project, changes } = await prepare(rawOptions);
            const blank = changes.filter((c) => !hasText(c.newName));
            const todo = changes.filter((c) => hasText(c.newName) && c.newName !== c.oldName);

            const count = ET.transact(project, "Rename items", () =>
                todo.map((c) => c.item.createSetNameAction(c.newName))
            );

            const message = `Renamed ${count} item(s). One Undo reverts them.`;
            if (blank.length) {
                return ET.warn(`${message}\nSkipped, the new name would be blank:\n${blank.map((c) => c.oldName).join("\n")}`);
            }
            return ET.ok(message);
        }
    };
})();
