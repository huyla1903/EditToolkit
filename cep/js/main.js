/*
@title        EditToolkit panel
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-30
@about        EditToolkit panel logic. Every tool action calls ET.run(command, args) in
              Premiere Pro and shows the returned { ok, warn, message, data } in the status bar.
              The plumbing (callHost, run, tabs, theme, state) is the same as MotionToolkit/js/main.js.
*/
(function () {
    "use strict";

    var STORAGE_KEY = "edittoolkit.ui";
    var HOST_NAME = "Premiere Pro";
    var statusEl = document.getElementById("status");
    var statusClose = document.getElementById("status-close");
    var uiState = loadState();

    // ---------------------------------------------------------------- helpers

    function $(id) {
        return document.getElementById(id);
    }

    function each(selector, fn) {
        Array.prototype.forEach.call(document.querySelectorAll(selector), fn);
    }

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

    function setStatus(message, kind) {
        statusEl.textContent = message || "";
        statusEl.className = "status" + (kind ? " is-" + kind : "");
        statusClose.hidden = !message || kind === "busy";
    }

    var LS = String.fromCharCode(0x2028);
    var LINE_SEPARATORS = new RegExp("[" + LS + String.fromCharCode(0x2029) + "]", "g");

    // JSON is valid ExtendScript literal syntax, except U+2028/2029 which ES3 treats as line breaks.
    function toLiteral(value) {
        return JSON.stringify(value).replace(LINE_SEPARATORS, function (ch) {
            return ch === LS ? "\\u2028" : "\\u2029";
        });
    }

    function callHost(command, args) {
        var script = "ET.run(" + toLiteral(command) + "," + toLiteral(args || []) + ")";
        return CEP.evalScript(script).then(function (raw) {
            try {
                return JSON.parse(raw);
            } catch (e) {
                return { ok: false, message: raw || "No response from " + HOST_NAME + "." };
            }
        });
    }

    // Runs a host command from a button: disables it while busy and reports the result.
    function run(button, command, args) {
        if (!CEP.isAvailable()) {
            setStatus("Not running inside " + HOST_NAME + ".", "error");
            return Promise.resolve({ ok: false });
        }

        button.disabled = true;
        setStatus("Working", "busy");

        return callHost(command, args).then(function (res) {
            button.disabled = false;
            setStatus(res.message || (res.ok ? "Done." : "Failed."), res.ok ? (res.warn ? "warn" : "ok") : "error");
            return res;
        });
    }

    // Two-click confirm for destructive buttons: the first click arms it for 4s.
    function armable(button, warning, onConfirm) {
        var label = button.textContent;
        var timer = null;

        function disarm() {
            clearTimeout(timer);
            timer = null;
            button.classList.remove("is-armed");
            button.textContent = label;
        }

        button.addEventListener("click", function () {
            if (!timer) {
                button.classList.add("is-armed");
                button.textContent = "Click again to confirm";
                setStatus(warning, "warn");
                timer = setTimeout(disarm, 4000);
                return;
            }
            disarm();
            onConfirm();
        });
    }

    // Persists a checkbox or text/number input under uiState[key].
    function remember(input, key) {
        var prop = input.type === "checkbox" ? "checked" : "value";
        if (uiState[key] !== undefined) {
            input[prop] = uiState[key];
        }
        input.addEventListener(input.type === "checkbox" ? "change" : "input", function () {
            uiState[key] = input[prop];
            saveState();
        });
    }

    // ---------------------------------------------------------------- boot

    function loadHost() {
        if (!CEP.isAvailable()) {
            setStatus("Open this panel from " + HOST_NAME + ": Window > Extensions > EditToolkit.", "warn");
            return;
        }

        var hostRoot = CEP.getExtensionPath() + "/host";
        var script =
            "(function(){try{" +
            "$.global.ET_HOST_ROOT=" + toLiteral(hostRoot) + ";" +
            "$.evalFile(File(ET_HOST_ROOT+'/main.jsx'));" +
            "return 'ok';" +
            "}catch(e){return 'Host load error: '+e.toString()+(e.line?' (line '+e.line+')':'');}})()";

        CEP.evalScript(script).then(function (result) {
            if (result === "ok") {
                setStatus("Ready.", "ok");
            } else {
                setStatus(result || "Could not load the ExtendScript host.", "error");
            }
        });
    }

    // The manifest's ExtensionBundleVersion is the single source of truth for the version.
    function showVersion() {
        var manifest = CEP.readTextFile(CEP.getExtensionPath() + "/CSXS/manifest.xml");
        var match = manifest && manifest.match(/ExtensionBundleVersion="([^"]+)"/);
        if (match) {
            $("version").textContent = "v" + match[1];
        }
    }

    function applyTheme() {
        var skin = CEP.getSkin();
        if (!skin || !skin.panelBackgroundColor) {
            return;
        }

        var c = skin.panelBackgroundColor.color;
        var r = Math.round(c.red);
        var g = Math.round(c.green);
        var b = Math.round(c.blue);
        var luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        document.documentElement.style.setProperty("--bg", "rgb(" + r + "," + g + "," + b + ")");
        document.documentElement.setAttribute("data-theme", luminance > 0.55 ? "light" : "dark");
    }

    // ---------------------------------------------------------------- navigation

    function initTabs() {
        var rail = document.querySelector(".rail");
        var buttons = Array.prototype.slice.call(rail.querySelectorAll("[data-tab]"));
        var panels = document.querySelectorAll(".tab-panel");

        function show(tab, focus) {
            buttons.forEach(function (btn) {
                var active = btn.getAttribute("data-tab") === tab;
                btn.classList.toggle("is-active", active);
                btn.setAttribute("aria-selected", active ? "true" : "false");
                btn.tabIndex = active ? 0 : -1;
                if (active && focus) {
                    btn.focus();
                }
            });
            Array.prototype.forEach.call(panels, function (panel) {
                panel.classList.toggle("is-active", panel.getAttribute("data-tab") === tab);
            });
            uiState.tab = tab;
            saveState();
        }

        buttons.forEach(function (btn) {
            btn.addEventListener("click", function () {
                show(btn.getAttribute("data-tab"));
            });
        });

        rail.addEventListener("keydown", function (e) {
            var keys = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
            var current = buttons.indexOf(document.activeElement);
            var next;
            if (current < 0) {
                return;
            }
            if (keys[e.key]) {
                next = (current + keys[e.key] + buttons.length) % buttons.length;
            } else if (e.key === "Home") {
                next = 0;
            } else if (e.key === "End") {
                next = buttons.length - 1;
            } else {
                return;
            }
            e.preventDefault();
            show(buttons[next].getAttribute("data-tab"), true);
        });

        var valid = buttons.some(function (btn) {
            return btn.getAttribute("data-tab") === uiState.tab;
        });
        show(valid ? uiState.tab : buttons[0].getAttribute("data-tab"));
    }

    // ---------------------------------------------------------------- tools

    // Plain buttons: data-cmd="module.fn" with optional data-args='[...]'.
    function initCommandButtons() {
        each("button[data-cmd]", function (btn) {
            btn.addEventListener("click", function () {
                var args = btn.hasAttribute("data-args") ? JSON.parse(btn.getAttribute("data-args")) : [];
                run(btn, btn.getAttribute("data-cmd"), args);
            });
        });
    }

    function initCleanup() {
        var keepBox = $("cleanup-keep");
        var unusedBox = $("cleanup-unused");

        remember(keepBox, "cleanupKeepSelection");
        remember(unusedBox, "cleanupRemoveUnused");

        $("cleanup-organize").addEventListener("click", function () {
            run(this, "cleanup.run", [false, keepBox.checked, unusedBox.checked]);
        });

        var reduceBtn = $("cleanup-reduce");
        armable(reduceBtn,
            "Click again within 4s to delete every item the selection does not use. Premiere undoes this step by step.",
            function () {
                run(reduceBtn, "cleanup.run", [true, keepBox.checked, unusedBox.checked]);
            });
    }

    function initReplaceItems() {
        var originalLabel = $("ri-original");

        $("ri-set").addEventListener("click", function () {
            run(this, "replaceItems.setOriginal").then(function (res) {
                originalLabel.textContent = res.ok && res.data ? res.data.name : "none";
            });
        });
    }

    function initFindUses() {
        var list = $("fu-list");

        function render(uses) {
            var multipleItems = uses.some(function (use) {
                return use.item !== uses[0].item;
            });

            list.textContent = "";
            list.hidden = uses.length === 0;

            uses.forEach(function (use) {
                var btn = document.createElement("button");
                var name = document.createElement("span");
                var where = document.createElement("span");

                btn.className = "use" + (use.disabled ? " is-disabled" : "");
                btn.setAttribute("role", "listitem");
                btn.title = use.sequence + "  " + use.kind + (use.track + 1) + "  " + use.timecode +
                    "\nClip: " + use.clip + (use.disabled ? " (disabled)" : "");

                name.className = "use-name";
                name.textContent = use.sequence;
                if (multipleItems) {
                    var sub = document.createElement("span");
                    sub.className = "sub";
                    sub.textContent = "  " + use.item;
                    name.appendChild(sub);
                }

                where.className = "use-where";
                where.textContent = use.kind + (use.track + 1) + "  " + use.timecode;

                btn.appendChild(name);
                btn.appendChild(where);
                btn.addEventListener("click", function () {
                    run(btn, "usage.reveal", [use]).then(function (res) {
                        if (res.ok) {
                            each(".use.is-current", function (el) {
                                el.classList.remove("is-current");
                            });
                            btn.classList.add("is-current");
                        }
                    });
                });
                list.appendChild(btn);
            });
        }

        $("fu-find").addEventListener("click", function () {
            run(this, "usage.find").then(function (res) {
                render(res.ok && res.data ? res.data.uses : []);
            });
        });

        $("fu-select").addEventListener("click", function () {
            run(this, "usage.selectInActive");
        });
    }

    function initDuplicateSequence() {
        var widthInput = $("dup-width");
        var heightInput = $("dup-height");

        $("dup-get").addEventListener("click", function () {
            run(this, "sequence.getSelectedSize").then(function (res) {
                if (res.ok && res.data) {
                    widthInput.value = res.data.width;
                    heightInput.value = res.data.height;
                }
            });
        });

        each(".dup-run", function (btn) {
            btn.addEventListener("click", function () {
                if (!widthInput.value || !heightInput.value) {
                    setStatus("Enter a width and height (↻ reads them from the sequence).", "error");
                    return;
                }
                run(btn, "sequence.duplicate", [
                    Number(widthInput.value),
                    Number(heightInput.value),
                    btn.getAttribute("data-method")
                ]);
            });
        });
    }

    function initRenamer() {
        var output = $("rn-output");
        var radios = Array.prototype.slice.call(document.querySelectorAll("input[name='rn-scope']"));
        var fields = {
            find: $("rn-find"),
            replace: $("rn-replace"),
            prefix: $("rn-prefix"),
            suffix: $("rn-suffix"),
            start: $("rn-start"),
            pad: $("rn-pad"),
            matchCase: $("rn-case"),
            clean: $("rn-clean"),
            numbering: $("rn-numbering"),
            clips: $("rn-clips"),
            sequences: $("rn-sequences"),
            bins: $("rn-bins")
        };

        Object.keys(fields).forEach(function (key) {
            remember(fields[key], "rename." + key);
        });

        function syncScope() {
            radios.forEach(function (radio) {
                radio.parentNode.classList.toggle("is-checked", radio.checked);
            });
        }

        radios.forEach(function (radio) {
            radio.checked = radio.value === (uiState.renameScope || "selected");
            radio.addEventListener("change", function () {
                uiState.renameScope = radio.value;
                saveState();
                syncScope();
            });
            radio.addEventListener("focus", function () {
                radio.parentNode.classList.add("is-focused");
            });
            radio.addEventListener("blur", function () {
                radio.parentNode.classList.remove("is-focused");
            });
        });
        syncScope();

        function updateNumbering() {
            fields.start.disabled = !fields.numbering.checked;
            fields.pad.disabled = !fields.numbering.checked;
        }
        fields.numbering.addEventListener("change", updateNumbering);
        updateNumbering();

        function options() {
            var scope = "selected";
            radios.forEach(function (radio) {
                if (radio.checked) {
                    scope = radio.value;
                }
            });
            return {
                scope: scope,
                find: fields.find.value,
                replace: fields.replace.value,
                prefix: fields.prefix.value,
                suffix: fields.suffix.value,
                numbering: fields.numbering.checked,
                start: Number(fields.start.value),
                pad: Number(fields.pad.value),
                matchCase: fields.matchCase.checked,
                clean: fields.clean.checked,
                clips: fields.clips.checked,
                sequences: fields.sequences.checked,
                bins: fields.bins.checked
            };
        }

        $("rn-preview").addEventListener("click", function () {
            run(this, "renamer.preview", [options()]).then(function (res) {
                output.hidden = !(res.ok && res.data);
                output.textContent = res.ok && res.data ? res.data.lines.join("\n") : "";
            });
        });

        $("rn-rename").addEventListener("click", function () {
            run(this, "renamer.rename", [options()]).then(function (res) {
                if (res.ok) {
                    output.hidden = true;
                }
            });
        });
    }

    // Render tab: settings are remembered; notes from the run go to the output box.
    function initRender() {
        var source = $("rq-source");
        var keywords = $("rq-keywords");
        var matchAll = $("rq-match-all");
        var range = $("rq-range");
        var folder = $("rq-folder");
        var preset = $("rq-preset");
        var nameMode = $("rq-name");
        var csv = $("rq-csv");
        var prefix = $("rq-prefix");
        var suffix = $("rq-suffix");
        var custom = $("rq-custom");
        var start = $("rq-start");
        var output = $("rq-output");
        var ameBtn = $("rq-ame");
        var ameLabel = ameBtn.textContent;
        var saved = uiState.render || {};
        var armTimer = null;

        function setSelect(select, value, fallback) {
            select.value = value === undefined ? fallback : value;
            if (select.value !== value) {
                select.value = fallback;
            }
        }

        setSelect(source, saved.source, "selected");
        keywords.value = saved.keywords || "";
        matchAll.checked = saved.matchAll === true;
        setSelect(range, saved.range, "entire");
        folder.value = saved.folder || "";
        preset.value = saved.preset || "";
        setSelect(nameMode, saved.nameMode, "name");
        csv.value = saved.csvPath || "";
        prefix.value = saved.prefix || "";
        setSelect(suffix, saved.suffixMode, "none");
        custom.value = saved.customSuffix !== undefined ? saved.customSuffix : "_V01a";
        start.checked = saved.startQueue === true;

        function updateVisibility() {
            $("rq-keywords-box").hidden = source.value !== "keywords";
            $("rq-csv-box").hidden = nameMode.value !== "csv";
            custom.hidden = suffix.value !== "custom";
        }

        function options() {
            return {
                source: source.value,
                keywords: keywords.value,
                matchAll: matchAll.checked,
                range: range.value,
                folder: folder.value,
                preset: preset.value,
                nameMode: nameMode.value,
                csvPath: csv.value,
                prefix: prefix.value,
                suffixMode: suffix.value,
                customSuffix: custom.value,
                startQueue: start.checked
            };
        }

        function store() {
            uiState.render = options();
            saveState();
            updateVisibility();
        }

        [source, keywords, matchAll, range, folder, preset, nameMode, csv, prefix, suffix, custom, start].forEach(function (el) {
            el.addEventListener("change", store);
        });
        updateVisibility();

        function browse(button, command, input) {
            run(button, command, [input.value]).then(function (res) {
                if (res.ok && res.data) {
                    input.value = res.data.path;
                    store();
                }
            });
        }

        $("rq-folder-browse").addEventListener("click", function () {
            browse(this, "render.chooseFolder", folder);
        });
        $("rq-preset-browse").addEventListener("click", function () {
            browse(this, "render.choosePreset", preset);
        });
        $("rq-csv-browse").addEventListener("click", function () {
            browse(this, "render.chooseCsv", csv);
        });

        function submit() {
            store();
            output.hidden = true;
            run(ameBtn, "render.run", [options()]).then(function (res) {
                var lines = res.data && res.data.lines ? res.data.lines : [];
                output.textContent = lines.join("\n");
                output.hidden = lines.length === 0;
            });
        }

        function disarm() {
            clearTimeout(armTimer);
            armTimer = null;
            ameBtn.classList.remove("danger", "is-armed");
            ameBtn.textContent = ameLabel;
        }

        // Sending every sequence (nested ones included) needs a second click within 4s.
        ameBtn.addEventListener("click", function () {
            if (source.value === "all" && !armTimer) {
                ameBtn.classList.add("danger", "is-armed");
                ameBtn.textContent = "Click again";
                setStatus("This sends every sequence in the project to Media Encoder, nested ones included. Click again within 4s to continue.", "warn");
                armTimer = setTimeout(disarm, 4000);
                return;
            }
            disarm();
            submit();
        });
    }

    // ---------------------------------------------------------------- start

    statusClose.addEventListener("click", function () {
        setStatus("");
    });

    applyTheme();
    CEP.onThemeChange(applyTheme);
    showVersion();
    initTabs();
    initCommandButtons();
    initCleanup();
    initReplaceItems();
    initFindUses();
    initDuplicateSequence();
    initRenamer();
    initRender();
    loadHost();
})();
