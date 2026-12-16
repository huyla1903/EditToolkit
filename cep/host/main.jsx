/*
@title        EditToolkit host
@version      0.2.0
@author       La Gia Huy
@since        2026-11-05
@updated      2026-12-16
@engine       ExtendScript (ECMA-262 3rd ed)
@target       Premiere Pro 2022 (22.0)+
@about        Entry point loaded by the EditToolkit CEP panel. Loads every tool module
              and exposes ET.run(command, args), which returns a JSON result string.
              The panel sets $.global.ET_HOST_ROOT before evaluating this file.
              Same structure as MotionToolkit/host/main.jsx.
*/

$.global.ET = {};

(function (ET) {
    var MODULES = [
        "util.jsx",
        "project.jsx",
        "renamer.jsx",
        "cleanup.jsx",
        "replaceItems.jsx",
        "usage.jsx",
        "sequence.jsx",
        "graphics.jsx",
        "render.jsx"
    ];

    var root = String($.global.ET_HOST_ROOT);

    for (var i = 0; i < MODULES.length; i++) {
        var file = File(root + "/" + MODULES[i]);
        if (!file.exists) {
            throw new Error("EditToolkit module not found: " + file.fsName);
        }
        $.evalFile(file);
    }

    ET.ping = function () {
        return ET.util.ok("Premiere Pro " + app.version);
    };

    // Resolves a dotted command such as "renamer.preview" and calls it with args.
    // Premiere has no undo groups, so there is nothing to close when a command fails.
    ET.run = function (command, args) {
        var U = ET.util;
        var parts = String(command).split(".");
        var context = ET;
        var target = ET;

        for (var i = 0; i < parts.length; i++) {
            context = target;
            target = target ? target[parts[i]] : null;
        }

        if (typeof target !== "function") {
            return U.toJSON(U.fail("Unknown command: " + command));
        }

        try {
            var result = target.apply(context, args || []);
            return U.toJSON(result === undefined ? U.ok("Done.") : result);
        } catch (e) {
            return U.toJSON(U.fail(e.toString() + (e.line ? " (line " + e.line + ")" : "")));
        }
    };
})($.global.ET);
