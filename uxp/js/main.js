/*
@title        EditToolkit UXP panel
@author       La Gia Huy
@since        2026-11-05
@updated      2026-12-16
@about        EditToolkit (UXP) panel logic. Same flow as cep/js/main.js, but the tools are plain
              async functions in this context (window.ET.*) instead of ExtendScript behind evalScript.
              Every tool returns { ok, warn, message, data }, shown in the status bar.
*/
(function () {
    "use strict";

    const ET = window.ET;
    const STORAGE_KEY = "edittoolkit.uxp.ui";
    const statusEl = document.getElementById("status");
    const statusClose = document.getElementById("status-close");
    const uiState = loadState();

    // ---------------------------------------------------------------- helpers

    const $ = (id) => document.getElementById(id);
    const each = (selector, fn) => Array.from(document.querySelectorAll(selector)).forEach(fn);
    // classList.toggle(name, force) is avoided: UXP's DOM is a subset.
    const toggleClass = (el, name, on) => (on ? el.classList.add(name) : el.classList.remove(name));
    const show = (el, visible) => toggleClass(el, "hidden", !visible);

    function loadState() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
        } catch (e) {
            return {};
        }
    }

    function saveState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(uiState));
        } catch (e) {
            // Storage unavailable; state just won't persist.
        }
    }

    // One element per line: UXP's white-space support is limited.
    function setStatus(message, kind) {
        statusEl.textContent = "";
        String(message || "").split("\n").forEach((line) => {
            const div = document.createElement("div");
            div.className = "status-line";
            div.textContent = line;
            statusEl.appendChild(div);
        });
        statusEl.className = "status" + (kind ? " is-" + kind : "");
        show(statusClose, !!message && kind !== "busy");
    }

    function setDisabled(el, disabled) {
        if (disabled) {
            el.setAttribute("disabled", "");
        } else {
            el.removeAttribute("disabled");
        }
    }

    // Runs a tool from a button: disables it while busy and reports the result.
    async function run(button, fn, ...args) {
        setDisabled(button, true);
        setStatus("Working...", "busy");
        let res;
        try {
            res = (await fn(...args)) || ET.ok("Done.");
        } catch (e) {
            res = ET.fail(e instanceof ET.UserError ? e.message : `Error: ${(e && e.message) || e}`);
            if (!(e instanceof ET.UserError)) {
                console.error(e);
            }
        }
        setDisabled(button, false);
        setStatus(res.message || (res.ok ? "Done." : "Failed."), res.ok ? (res.warn ? "warn" : "ok") : "error");
        return res;
    }

    function onClick(el, handler) {
        el.addEventListener("click", () => {
            if (!el.hasAttribute("disabled")) {
                handler();
            }
        });
    }

    // Two-click confirm for destructive buttons: the first click arms it for 4s.
    // needsConfirm() decides per click whether the confirm step applies.
    function armable(button, warning, onConfirm, needsConfirm = () => true) {
        const label = button.textContent;
        let timer = null;

        const disarm = () => {
            clearTimeout(timer);
            timer = null;
            button.textContent = label;
        };

        onClick(button, () => {
            if (!timer && needsConfirm()) {
                button.textContent = "Click again to confirm";
                setStatus(warning, "warn");
                timer = setTimeout(disarm, 4000);
                return;
            }
            disarm();
            onConfirm();
        });
    }

    // Persists an sp-checkbox (checked) or a text field / textarea (value) under uiState[key].
    function remember(el, key, isCheckbox) {
        const prop = isCheckbox ? "checked" : "value";
        if (uiState[key] !== undefined) {
            el[prop] = uiState[key];
        }
        el.addEventListener(isCheckbox ? "change" : "input", () => {
            uiState[key] = el[prop];
            saveState();
        });
    }

    // sp-picker value: read from the selected sp-menu-item's value attribute (selectedIndex is the
    // property UXP supports reliably).
    const pickerItems = (picker) => Array.from(picker.querySelectorAll("sp-menu-item"));

    function pickerValue(picker) {
        const items = pickerItems(picker);
        const item = items[picker.selectedIndex] || items.find((i) => i.hasAttribute("selected")) || items[0];
        return item ? item.getAttribute("value") : "";
    }

    function setPickerValue(picker, value) {
        const items = pickerItems(picker);
        const index = items.findIndex((i) => i.getAttribute("value") === value);
        if (index < 0) {
            return;
        }
        items.forEach((item, i) => (i === index ? item.setAttribute("selected", "") : item.removeAttribute("selected")));
        picker.selectedIndex = index;
    }

    // One element per line in an output box.
    function setOutput(output, lines) {
        output.textContent = "";
        lines.forEach((line) => {
            const div = document.createElement("div");
            div.className = "output-line";
            div.textContent = line;
            output.appendChild(div);
        });
        show(output, lines.length > 0);
    }

    async function showVersion() {
        try {
            const folder = await require("uxp").storage.localFileSystem.getPluginFolder();
            const manifest = JSON.parse(await (await folder.getEntry("manifest.json")).read());
            $("version").textContent = "v" + manifest.version;
        } catch (e) {
            // Version label is optional.
        }
    }

    // ---------------------------------------------------------------- navigation

    function initTabs() {
        const tabs = Array.from(document.querySelectorAll(".tab"));
        const panels = Array.from(document.querySelectorAll(".tab-panel"));

        const select = (tab) => {
            tabs.forEach((t) => toggleClass(t, "is-active", t.getAttribute("data-tab") === tab));
            panels.forEach((p) => toggleClass(p, "is-active", p.getAttribute("data-tab") === tab));
            uiState.tab = tab;
            saveState();
        };

        tabs.forEach((t) => {
            t.addEventListener("click", () => select(t.getAttribute("data-tab")));
            t.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    select(t.getAttribute("data-tab"));
                }
            });
        });

        select(tabs.some((t) => t.getAttribute("data-tab") === uiState.tab) ? uiState.tab : tabs[0].getAttribute("data-tab"));
    }

    // ---------------------------------------------------------------- tools

    function initFindUses() {
        const list = $("fu-list");

        function render(uses) {
            const multipleItems = uses.some((use) => use.item !== uses[0].item);
            list.textContent = "";
            show(list, uses.length > 0);

            uses.forEach((use) => {
                const row = document.createElement("div");
                const name = document.createElement("div");
                const where = document.createElement("div");

                row.className = "use" + (use.disabled ? " is-disabled" : "");
                row.title = `${use.sequence}  ${use.kind}${use.track + 1}  ${use.timecode}\nClip: ${use.clip}` +
                    (use.disabled ? " (disabled)" : "");

                name.className = "use-name";
                name.textContent = use.sequence;
                if (multipleItems) {
                    const sub = document.createElement("span");
                    sub.className = "use-sub";
                    sub.textContent = "  " + use.item;
                    name.appendChild(sub);
                }

                where.className = "use-where";
                where.textContent = `${use.kind}${use.track + 1}  ${use.timecode}`;

                row.appendChild(name);
                row.appendChild(where);
                row.addEventListener("click", async () => {
                    const res = await run(row, ET.usage.reveal, use);
                    if (res.ok) {
                        each(".use.is-current", (el) => el.classList.remove("is-current"));
                        row.classList.add("is-current");
                    }
                });
                list.appendChild(row);
            });
        }

        const findBtn = $("fu-find");
        onClick(findBtn, async () => {
            const res = await run(findBtn, ET.usage.find);
            render(res.ok && res.data ? res.data.uses : []);
        });

        const selectBtn = $("fu-select");
        onClick(selectBtn, () => run(selectBtn, ET.usage.selectInActive));
    }

    function initCleanup() {
        const keepBox = $("cleanup-keep");
        const unusedBox = $("cleanup-unused");
        remember(keepBox, "cleanupKeepSelection", true);
        remember(unusedBox, "cleanupRemoveUnused", true);

        const organizeBtn = $("cleanup-organize");
        onClick(organizeBtn, () => run(organizeBtn, ET.cleanup.run, false, keepBox.checked, unusedBox.checked));

        const reduceBtn = $("cleanup-reduce");
        armable(reduceBtn, "Click again within 4s to delete every item the selection does not use.", () =>
            run(reduceBtn, ET.cleanup.run, true, keepBox.checked, unusedBox.checked)
        );
    }

    function initReplaceItems() {
        const label = $("ri-original");
        const setBtn = $("ri-set");
        onClick(setBtn, async () => {
            const res = await run(setBtn, ET.replaceItems.setOriginal);
            label.textContent = res.ok && res.data ? res.data.name : "none";
        });

        const replaceBtn = $("ri-replace");
        onClick(replaceBtn, () => run(replaceBtn, ET.replaceItems.replaceDuplicates));

        const matchBtn = $("ri-match-in");
        onClick(matchBtn, () => run(matchBtn, ET.replaceItems.matchInPoint));
    }

    function initDuplicateSequence() {
        const widthInput = $("dup-width");
        const heightInput = $("dup-height");

        const getBtn = $("dup-get");
        onClick(getBtn, async () => {
            const res = await run(getBtn, ET.sequence.getSelectedSize);
            if (res.ok && res.data) {
                widthInput.value = String(res.data.width);
                heightInput.value = String(res.data.height);
            }
        });

        each(".dup-run", (btn) => {
            onClick(btn, () => {
                if (!widthInput.value || !heightInput.value) {
                    setStatus("Enter a width and height (Get reads them from the sequence).", "error");
                    return;
                }
                run(btn, ET.sequence.duplicate, Number(widthInput.value), Number(heightInput.value), btn.getAttribute("data-method"));
            });
        });
    }

    function initFlattenTransforms() {
        const btn = $("gr-flatten");
        onClick(btn, () => run(btn, ET.graphics.flattenTransforms));
    }

    function initRenamer() {
        const output = $("rn-output");
        const radios = Array.from(document.querySelectorAll("#rn-scope sp-radio"));
        const text = {
            find: $("rn-find"),
            replace: $("rn-replace"),
            prefix: $("rn-prefix"),
            suffix: $("rn-suffix"),
            start: $("rn-start"),
            pad: $("rn-pad")
        };
        const checks = {
            matchCase: $("rn-case"),
            clean: $("rn-clean"),
            numbering: $("rn-numbering"),
            clips: $("rn-clips"),
            sequences: $("rn-sequences"),
            bins: $("rn-bins")
        };

        Object.keys(text).forEach((key) => remember(text[key], "rename." + key, false));
        Object.keys(checks).forEach((key) => remember(checks[key], "rename." + key, true));

        const savedScope = uiState.renameScope || "selected";
        radios.forEach((radio) => {
            radio.checked = radio.getAttribute("value") === savedScope;
        });
        $("rn-scope").addEventListener("change", () => {
            const selected = radios.find((r) => r.checked);
            uiState.renameScope = selected ? selected.getAttribute("value") : "selected";
            saveState();
        });

        const updateNumbering = () => {
            setDisabled(text.start, !checks.numbering.checked);
            setDisabled(text.pad, !checks.numbering.checked);
        };
        checks.numbering.addEventListener("change", updateNumbering);
        updateNumbering();

        const options = () => {
            const selected = radios.find((r) => r.checked);
            return {
                scope: selected ? selected.getAttribute("value") : "selected",
                find: text.find.value,
                replace: text.replace.value,
                prefix: text.prefix.value,
                suffix: text.suffix.value,
                start: Number(text.start.value),
                pad: Number(text.pad.value),
                numbering: checks.numbering.checked,
                matchCase: checks.matchCase.checked,
                clean: checks.clean.checked,
                clips: checks.clips.checked,
                sequences: checks.sequences.checked,
                bins: checks.bins.checked
            };
        };

        const previewBtn = $("rn-preview");
        onClick(previewBtn, async () => {
            const res = await run(previewBtn, ET.renamer.preview, options());
            setOutput(output, res.ok && res.data ? res.data.lines : []);
        });

        const renameBtn = $("rn-rename");
        onClick(renameBtn, async () => {
            const res = await run(renameBtn, ET.renamer.rename, options());
            if (res.ok) {
                show(output, false);
            }
        });
    }

    // Render tab: settings are remembered; notes from the run go to the output box.
    function initRender() {
        const output = $("rq-output");
        const pickers = {
            source: [$("rq-source"), "selected"],
            range: [$("rq-range"), "entire"],
            nameMode: [$("rq-name"), "name"],
            suffixMode: [$("rq-suffix"), "none"]
        };
        const text = {
            keywords: $("rq-keywords"),
            folder: $("rq-folder"),
            preset: $("rq-preset"),
            csvPath: $("rq-csv"),
            prefix: $("rq-prefix"),
            customSuffix: $("rq-custom")
        };
        const checks = {
            matchAll: $("rq-match-all"),
            startQueue: $("rq-start")
        };

        if (uiState["render.customSuffix"] === undefined) {
            text.customSuffix.value = "_V01a";
        }
        Object.keys(text).forEach((key) => remember(text[key], "render." + key, false));
        Object.keys(checks).forEach((key) => remember(checks[key], "render." + key, true));

        const updateVisibility = () => {
            show($("rq-keywords-box"), pickerValue(pickers.source[0]) === "keywords");
            show($("rq-csv-box"), pickerValue(pickers.nameMode[0]) === "csv");
            show(text.customSuffix, pickerValue(pickers.suffixMode[0]) === "custom");
        };

        Object.keys(pickers).forEach((key) => {
            const [picker, fallback] = pickers[key];
            setPickerValue(picker, uiState["render." + key] || fallback);
            picker.addEventListener("change", () => {
                uiState["render." + key] = pickerValue(picker);
                saveState();
                updateVisibility();
            });
        });
        updateVisibility();

        const options = () => {
            const opts = {};
            Object.keys(pickers).forEach((key) => (opts[key] = pickerValue(pickers[key][0])));
            Object.keys(text).forEach((key) => (opts[key] = text[key].value));
            Object.keys(checks).forEach((key) => (opts[key] = checks[key].checked));
            return opts;
        };

        const browse = (button, fn, input, key) => {
            onClick(button, async () => {
                const res = await run(button, fn);
                if (res.ok && res.data) {
                    input.value = res.data.path;
                    uiState["render." + key] = res.data.path;
                    saveState();
                }
            });
        };
        browse($("rq-folder-browse"), ET.render.chooseFolder, text.folder, "folder");
        browse($("rq-preset-browse"), ET.render.choosePreset, text.preset, "preset");
        browse($("rq-csv-browse"), ET.render.chooseCsv, text.csvPath, "csvPath");

        // Sending every sequence (nested ones included) needs a second click within 4s.
        const ameBtn = $("rq-ame");
        armable(
            ameBtn,
            "This sends every sequence in the project to Media Encoder, nested ones included. Click again within 4s to continue.",
            async () => {
                show(output, false);
                const res = await run(ameBtn, ET.render.run, options());
                setOutput(output, res.data && res.data.lines ? res.data.lines : []);
            },
            () => pickerValue(pickers.source[0]) === "all"
        );
    }

    // ---------------------------------------------------------------- start

    function start() {
        onClick(statusClose, () => setStatus(""));
        initTabs();
        initFindUses();
        initCleanup();
        initReplaceItems();
        initDuplicateSequence();
        initFlattenTransforms();
        initRenamer();
        initRender();
        showVersion();
        setStatus("Ready.", "ok");
    }

    // The panel's lifecycle hooks; the UI itself is wired once when the script loads.
    try {
        require("uxp").entrypoints.setup({
            panels: {
                editToolkit: {
                    show() {}
                }
            }
        });
    } catch (e) {
        // setup() may only be called once; ignore on reload.
    }

    start();
})();
