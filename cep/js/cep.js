/*
@title        EditToolkit CEP bridge
@author       La Gia Huy
@since        2026-11-05
@updated      2026-11-05
@about        Minimal replacement for Adobe's CSInterface.js, covering only what EditToolkit needs.
              Copied from MotionToolkit/js/cep.js.
*/
window.CEP = (function () {
    "use strict";

    var bridge = window.__adobe_cep__ || null;

    function isAvailable() {
        return bridge !== null;
    }

    function evalScript(script) {
        return new Promise(function (resolve) {
            if (!bridge) {
                resolve("");
                return;
            }
            bridge.evalScript(script, resolve);
        });
    }

    // Same normalisation CSInterface.getSystemPath applies: decode and strip the file:// prefix.
    function getExtensionPath() {
        if (!bridge) {
            return "";
        }
        var path = decodeURI(bridge.getSystemPath("extension"));
        return navigator.platform.indexOf("Win") === 0
            ? path.replace("file:///", "")
            : path.replace("file://", "");
    }

    // Reads a text file with CEP's built-in file API. Returns null when unavailable.
    function readTextFile(path) {
        if (!window.cep || !window.cep.fs) {
            return null;
        }
        var result = window.cep.fs.readFile(path);
        return result.err === 0 ? result.data : null;
    }

    function getSkin() {
        if (!bridge) {
            return null;
        }
        try {
            return JSON.parse(bridge.getHostEnvironment()).appSkinInfo;
        } catch (e) {
            return null;
        }
    }

    function onThemeChange(callback) {
        if (bridge) {
            bridge.addEventListener("com.adobe.csxs.events.ThemeColorChanged", callback);
        }
    }

    return {
        isAvailable: isAvailable,
        evalScript: evalScript,
        getExtensionPath: getExtensionPath,
        readTextFile: readTextFile,
        getSkin: getSkin,
        onThemeChange: onThemeChange
    };
})();
