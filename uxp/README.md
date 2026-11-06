# EditToolkit UXP (Premiere Pro plugin)

UXP version of [`../EditToolkit/`](../EditToolkit/) (the CEP extension, which is kept). Adobe is
moving Premiere Pro extensions from CEP/ExtendScript to UXP; this version runs on the UXP
Premiere API (`require("premierepro")`) with no ExtendScript.

Requires Premiere Pro 26.0 or newer (`host.minVersion` in `manifest.json`). Written against
`@adobe/premierepro` type definitions 27.0.0-beta.57 and not yet run in Premiere. If an older
26.x build lacks a method, the status bar shows the error; raise `minVersion` accordingly.

## Install

**Development** (live edits): open the **UXP Developer Tool** (Creative Cloud app). Turn on
Developer Mode when it asks (one-time, needs admin). Click **Add Plugin**, pick this folder's
`manifest.json`, then **Load**. The panel appears under **Window > UXP Plugins > EditToolkit**.
After editing, click **Reload** in the UXP Developer Tool.

**For colleagues**: in the UXP Developer Tool, choose **... > Package** to build a `.ccx`.
Double-clicking the `.ccx` installs it through Creative Cloud.

## Layout

```
manifest.json     plugin id, host (premierepro 26.0+), panel entrypoint and sizes
index.html        panel markup: tabs, sections, Spectrum widgets (sp-button, sp-checkbox, ...)
css/style.css     UXP-safe CSS (flexbox only, no grid or web fonts)
js/core.js        result objects, ET.transact (one undo step), project/sequence helpers
js/renamer.js     Rename
js/cleanup.js     Cleanup (Organize / Remove unused / Reduce to selection)
js/replaceItems.js Replace clips
js/sequence.js    Duplicate sequence (Max / Min)
js/usage.js       Find uses
js/main.js        UI wiring; calls ET.<tool>.<fn>() directly
```

Every tool is an `async` function returning `{ ok, warn, message, data }`, like the CEP host.
Throwing `ET.UserError` shows its message as a failed result.

## Differences from the CEP version

| | CEP (`EditToolkit/`) | UXP (this folder) |
|---|---|---|
| Undo | Every change is its own undo step | Rename is one step; Cleanup and Duplicate are a few steps (one per transaction) |
| Removing clips | Moved to a temporary bin that is deleted | Removed directly |
| Consolidate Duplicates | Run by Cleanup and Replace clips | Not in the UXP API: run **Edit > Consolidate Duplicates** yourself |
| Auto Reframe | Button on the Sequence tab | Not in the UXP API, so no button |
| Replace clips relink | `changeMediaPath` | `changeMediaFilePath`, documented as not undoable |
| UI | HTML buttons, DM Sans font | Spectrum widgets, host font; tabs on top |

The rename rules, bin names, scale maths and Find uses behaviour are the same as the CEP version.
They are duplicated in modern JavaScript, so change both versions when changing a rule.

## Tool notes

- **Find uses**: as in the CEP version. Selection uses `TrackItemSelection` and
  `Sequence.setSelection`, so linked audio/video follow Premiere's own linking.
- **Cleanup**: bins 01 Sequences, 02 Nested, Footage/<extension>, Generated. Undo steps: remove
  (if any), create bins, move, delete empty bins. Clips used only inside a merged clip look unused.
- **Duplicate sequence**: clone (one undo step), then rename + frame size + Motion > Scale /
  Scale Width / Position rescale, keyframes and their interpolation included (second step).
  Not yet checked: whether clips with *Scale to Frame Size* are also rescaled by Premiere.
- **Rename**: all renames in one transaction.
