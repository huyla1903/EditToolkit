# EditToolkit UXP (Premiere Pro plugin)

UXP version of [`../EditToolkit/`](../EditToolkit/) (the CEP extension, which is kept). It runs on the UXP Premiere API (`require("premierepro")`) with no ExtendScript.

## 💡 Motivation

Adobe is moving Premiere Pro extensions from CEP/ExtendScript to UXP. The CEP version of EditToolkit also has a practical limit: Premiere's ExtendScript has no undo groups, so every rename, move or property change is its own undo step.

This plugin ports the EditToolkit tools to UXP ahead of that move. Changes go through transactions, so Rename is one undo step and Cleanup and Duplicate sequence are a few.

## 🚀 Quick Start

Requires Premiere Pro 26.0 or newer (`host.minVersion` in `manifest.json`) and the **UXP Developer Tool** (installed from the Creative Cloud app).

1. Open the UXP Developer Tool and turn on Developer Mode when it asks (one-time, needs admin).
2. Click **Add Plugin** and pick this folder's `manifest.json`.
3. Click **Load**.
4. In Premiere Pro, open **Window > UXP Plugins > EditToolkit**.

Written against `@adobe/premierepro` type definitions 27.0.0-beta.57 and not yet run in Premiere. If an older 26.x build lacks a method, the status bar shows the error; raise `minVersion` accordingly.

## 📖 Usage

### Install

**Development** (live edits): open the **UXP Developer Tool** (Creative Cloud app). Turn on Developer Mode when it asks (one-time, needs admin). Click **Add Plugin**, pick this folder's `manifest.json`, then **Load**. The panel appears under **Window > UXP Plugins > EditToolkit**. After editing, click **Reload** in the UXP Developer Tool.

**For colleagues**: in the UXP Developer Tool, choose **... > Package** to build a `.ccx`. Double-clicking the `.ccx` installs it through Creative Cloud.

### Differences from the CEP version

| | CEP (`EditToolkit/`) | UXP (this folder) |
|---|---|---|
| Undo | Every change is its own undo step | Rename is one step; Cleanup and Duplicate are a few steps (one per transaction) |
| Removing clips | Moved to a temporary bin that is deleted | Removed directly |
| Consolidate Duplicates | Run by Cleanup and Replace clips | Not in the UXP API: run **Edit > Consolidate Duplicates** yourself |
| Auto Reframe | Button on the Sequence tab | Not in the UXP API, so no button |
| Replace clips relink | `changeMediaPath` | `changeMediaFilePath`, documented as not undoable |
| UI | HTML buttons, DM Sans font | Spectrum widgets, host font; tabs on top |

The rename rules, bin names, scale maths and Find uses behaviour are the same as the CEP version. They are duplicated in modern JavaScript, so change both versions when changing a rule.

### Tool notes

- **Find uses**: as in the CEP version. Selection uses `TrackItemSelection` and `Sequence.setSelection`, so linked audio/video follow Premiere's own linking.
- **Cleanup**: bins 01 Sequences, 02 Nested, Footage/<extension>, Generated. Undo steps: remove (if any), create bins, move, delete empty bins. Clips used only inside a merged clip look unused.
- **Duplicate sequence**: clone (one undo step), then rename + frame size + Motion > Scale / Scale Width / Position rescale, keyframes and their interpolation included (second step). Not yet checked: whether clips with *Scale to Frame Size* are also rescaled by Premiere.
- **Rename**: all renames in one transaction.

### Layout

```text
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

Every tool is an `async` function returning `{ ok, warn, message, data }`, like the CEP host. Throwing `ET.UserError` shows its message as a failed result.

## 🤝 Contributing

### Clone the repo

EditToolkit UXP lives in the `EditToolkit` repository:

```bash
git clone https://github.com/huyla1903/EditToolkit.git
cd EditToolkit/uxp
```

### Run it locally

Load the folder in the UXP Developer Tool as described in [Install](#install) (**Add Plugin** > `manifest.json` > **Load**), then click **Reload** after each edit. This is modern JavaScript, so the ES3 rules for the `.jsx` scripts don't apply, but UXP supports only part of CSS and the DOM: no grid, no `@font-face`, no `dataset`. Mutations go through `ET.transact` so they form one undo step.

### Test your changes

There is no automated test suite, and the plugin has not yet been run in Premiere. Test by hand in Premiere Pro 26.0 or newer, on a copy of a project:

1. Open a test project with a few bins, clips, a nested sequence and duplicate clips.
2. Load the plugin, open **Window > UXP Plugins > EditToolkit**, select the items in the Project panel (or open a sequence), and click the changed tool's button.
3. Check the status bar for the tool's message. An error there often means the Premiere build lacks an API method.
4. Check the result in the Project panel or sequence, then use **Edit > Undo** and check it takes the expected number of steps (one for Rename; a few for Cleanup and Duplicate sequence). Replace clips' relink is documented as not undoable.
5. Use the UXP Developer Tool's **Debug** option on the loaded plugin to see console errors.
6. If you changed a rename rule, bin name or the scale maths, make the same change in [`../EditToolkit/host/`](../EditToolkit/host/) and test both versions.

Say in the pull request which Premiere Pro version you tested in, or that the change has not been run in Premiere.

### Submit a pull request

If you'd like to contribute, please fork the repository and open a pull request to the `main` branch.
