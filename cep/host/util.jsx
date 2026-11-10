/*
@title        EditToolkit util
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Shared helpers: result objects and JSON serialisation.
              Same as MotionToolkit/host/util.jsx minus the After Effects lookups.
*/

(function (ET) {
    var U = ET.util = {};

    U.MSG_NO_PROJECT = "Please open a project first.";

    U.ok = function (message, data) {
        return { ok: true, message: message, data: data === undefined ? null : data };
    };

    U.warn = function (message, data) {
        return { ok: true, warn: true, message: message, data: data === undefined ? null : data };
    };

    U.fail = function (message) {
        return { ok: false, message: message, data: null };
    };

    // Escapes everything outside printable ASCII so the result survives the CEP bridge intact.
    function quote(value) {
        var s = String(value);
        var out = "\"";

        for (var i = 0; i < s.length; i++) {
            var ch = s.charAt(i);
            var code = s.charCodeAt(i);

            if (ch === "\"") {
                out += "\\\"";
            } else if (ch === "\\") {
                out += "\\\\";
            } else if (ch === "\n") {
                out += "\\n";
            } else if (ch === "\r") {
                out += "\\r";
            } else if (ch === "\t") {
                out += "\\t";
            } else if (code < 32 || code > 126) {
                var hex = code.toString(16);
                while (hex.length < 4) {
                    hex = "0" + hex;
                }
                out += "\\u" + hex;
            } else {
                out += ch;
            }
        }

        return out + "\"";
    }

    U.toJSON = function (value) {
        var parts = [];
        var i;

        if (value === null || value === undefined) {
            return "null";
        }

        switch (typeof value) {
            case "string":
                return quote(value);
            case "number":
                return isFinite(value) ? String(value) : "null";
            case "boolean":
                return value ? "true" : "false";
        }

        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) {
                parts[parts.length] = U.toJSON(value[i]);
            }
            return "[" + parts.join(",") + "]";
        }

        if (typeof value === "object") {
            for (var key in value) {
                if (value.hasOwnProperty(key)) {
                    parts[parts.length] = quote(key) + ":" + U.toJSON(value[key]);
                }
            }
            return "{" + parts.join(",") + "}";
        }

        return "null";
    };

    U.trim = function (value) {
        return String(value).replace(/^\s+|\s+$/g, "");
    };
})($.global.ET);
