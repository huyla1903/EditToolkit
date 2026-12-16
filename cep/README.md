# EditToolkit (Premiere Pro extension)

A dockable CEP panel for Premiere Pro, built like [MotionToolkit](https://github.com/huyla1903/MotionToolkit) (After Effects): same panel shell, styling and `{ ok, warn, message, data }` host protocol, with Premiere host modules.

## 💡 Motivation

Editors in Premiere Pro need the same housekeeping that MotionToolkit gives After Effects users: tidying the Project panel into bins, removing unused clips, merging duplicate clips, batch renaming, and making Max/Min versions of a sequence at another frame size. Premiere also has no built-in way to list where a clip is used across all sequences (only the reverse, Reveal in Project).

EditToolkit brings these tools into one dockable panel, ported from MotionToolkit and the old standalone Premiere rename script:

| Section | Ported from |
| --- | --- |
| Find uses (Project tab) | New: the reverse of Premiere's Reveal in Project |
| Cleanup (Project tab) | `MotionToolkit/host/cleanup.jsx` (from `OCD_v0.3.2.jsx`) |
| Replace clips (Project tab) | `MotionToolkit/host/replaceItems.jsx` |
| Duplicate sequence (Sequence tab) | Duplicate Comp in `MotionToolkit/host/expression.jsx` |
| Flatten transforms (Sequence tab) | New: folds Video Motion and Vector Motion of graphic clips into one transform (`host/graphics.jsx`, UXP: `uxp/js/graphics.js`) |
| Rename | `MotionToolkit/host/renamer.jsx` + `BatchRename_Premiere_v0.1.1.jsx` (not part of this repository) |
| Render (send to Media Encoder) | `MotionToolkit/host/render.jsx` |

The MotionToolkit Expression, Find & Replace Expressions, Presets and Reset tools have no Premiere counterpart here.

## 🚀 Quick Start

Requires Premiere Pro 2022 or newer on Windows or macOS. Auto Reframe needs Premiere's Auto Reframe feature (2020+).

1. Double-click `install.bat` (Windows) or `install.command` (Mac, from the zip described in [Install (macOS)](#install-macos)).
2. Restart Premiere Pro.
3. Open **Window > Extensions > EditToolkit** and dock it.

## 📖 Usage

### Install (Windows)

Double-clicking `install.bat` installs a standalone copy, so the folder can be deleted afterwards. `install.bat -Uninstall` removes the extension. To link instead of copying, run `install.ps1` directly:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1          # link this folder (edits apply live)
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Copy    # standalone copy, e.g. for colleagues
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

Like MotionToolkit's installer, it turns on `PlayerDebugMode` for CSXS 11–13 so Premiere loads the unsigned extension, and installs to `%APPDATA%\Adobe\CEP\extensions\com.lagiahuy.edittoolkit`. A copy replaces the previous install completely (close Premiere Pro first; the installer stops with a message if a file is in use) and leaves out development files (`.debug`, `.git*`, the installer, this README).

Restart Premiere Pro, then open **Window > Extensions > EditToolkit** and dock it.

### Install (macOS)

Same as MotionToolkit: run `py -3 package_mac.py` on Windows and send the resulting `EditToolkit_<version>_mac.zip` (in your Downloads folder) to Mac users, who unzip it and double-click `install.command`. Don't hand out a plain copy of the folder: it loses the executable bit of `install.command` and may have CRLF line endings. The installer turns on `PlayerDebugMode` for CSXS 11–13 and installs a fresh copy to `~/Library/Application Support/Adobe/CEP/extensions/com.lagiahuy.edittoolkit`. `bash install.command --uninstall` removes it. Not tested on a Mac yet. On a Mac the Render tool may not find Adobe's default H.264 preset (it searches `Program Files/Adobe`); choose an `.epr` preset in that case.

### Tool notes

- **Find uses** lists every use of the clips or sequences selected in the Project panel, across all sequences (video and audio tracks, up to 500 uses). Clicking a use opens that sequence, puts the playhead on the clip and selects it. *Select in active* selects every use in the sequence open in the Timeline. The scripting API cannot change a timeline clip's source, so replacing is done with Premiere's own **Alt-drag** of the new item onto the selected clip, or **Replace With Clip > From Bin**. Both keep effects, keyframes and duration. Uses inside a nested sequence are listed under that nested sequence, not under the sequences that contain it.
- **Cleanup** sorts into `01 Sequences` (sequences not used in another sequence), `02 Nested`, `Footage/<file extension>` and `Generated` (titles, mattes, adjustment layers, bars and tone). Existing root bins with these names are reused; bins left empty are deleted. It first runs Premiere's Consolidate Duplicates, except with *Keep selection in place*. The scripting API cannot delete a clip, so *Remove unused clips* and *Reduce to selection* move the items into a temporary bin and delete that bin. Usage is read from the clips on the tracks of every sequence; clips used only inside a merged clip look unused.
- **Replace clips** cannot swap a clip's source in a sequence (no API for it). It relinks each selected duplicate to the original's file (`changeMediaPath`), then runs Consolidate Duplicates, which merges them and points the sequences at one clip. Clips with different in/out points may stay as separate items, but they play the original's media. Sequences and generated media are skipped.
- **Replace in timeline > Match In point** (keep timestamp) sets the In mark of the item selected in the Project panel (clip or sequence) to the in point of the one clip selected in the active sequence, and warns when the item has too little media after it. Premiere's **Replace With Clip > From Bin** (or Alt-drag) then swaps the clip starting at that In mark, so it shows the same source moment and keeps effects, keyframes and duration. The scripting API can't run that command itself; give it a keyboard shortcut. The In mark stays on the item afterwards.
- **Duplicate sequence** works on the sequence selected in the Project panel, or else the active one. Max/Min clone the sequence, set the new frame size and multiply Motion > Scale (and Scale Width) of every video clip by the cover/contain factor; Position offsets from the centre are scaled too, keyframes included. Not yet checked: clips with *Scale to Frame Size* turned on may also be rescaled by Premiere itself and come out scaled twice, so check them. Auto Reframe uses Premiere's own reframing at the new aspect ratio.
- **Rename**: line N of Find pairs with line N of Replace with; `*` and `?` are wildcards. Then prefix/suffix, then `_01`-style numbering in Project panel order.
- **Render** queues sequences in Adobe Media Encoder (`app.encoder.encodeSequence`) with the file name built here: sequence name or CSV size map, an optional prefix (an `_` is added if missing) and a none / timestamp / custom suffix, as in MotionToolkit's Render tab. Sequences come from the Project panel selection (else the active sequence), all sequences, or name keywords. The encoding settings come from an AME preset `.epr` file (save one from Media Encoder's Preset Browser or Premiere's Export Settings). With the preset field empty, Adobe's system preset **H.264 > Match Source - High bitrate** is used (`MediaIO/systempresets/4E49434B_48323634/00 - Match Source - High bitrate.epr`, looked up in the running Premiere Pro's folder, then in every Premiere Pro / Media Encoder folder under Program Files\Adobe, newest first). The preset's file extension is read with `getExportFileExtension`. If a file with that name already exists, or two sequences get the same name, the render is queued as `_v2`, `_v3`, ... Unlike After Effects, the script can't clear the AME queue, and there is no comment-based name.

### Differences from After Effects

- **No undo groups.** Premiere's ExtendScript has no `beginUndoGroup`, so every rename, move or property change is its own undo step. Use Preview before Rename, and save before Reduce.
- **0-based collections**: `bin.children[i]`, `sequence.videoTracks[i]`, `track.clips[i]`.
- **No parent property** on project items: `host/project.jsx` walks the tree from the root.
- **Selection** comes from `app.getCurrentProjectViewSelection()` (the last active Project panel), falling back to every open project view.

### Layout

```text
CSXS/manifest.xml   extension id, host (PPRO 22.0+), panel size
index.html          panel markup: a rail of tabs, each a .tab-panel of sections
css/style.css       MotionToolkit's stylesheet plus the Rename scope / checkbox rows
fonts/              DM Sans and DM Mono (SIL Open Font License)
js/cep.js           tiny CSInterface replacement (copy of MotionToolkit's)
js/main.js          UI wiring; calls ET.run("module.fn", [args]) in Premiere
host/main.jsx       loads the host modules and defines ET.run
host/util.jsx       result objects, JSON
host/project.jsx    Premiere project-tree helpers: walk bins, item kinds, selection, clip usage
host/*.jsx          one ExtendScript module per tool
.debug              remote debugging on http://localhost:8093
```

To add a tool, create `host/myTool.jsx` (`ET.myTool = {...}`), add it to `MODULES` in `host/main.jsx`, and add `<button data-cmd="myTool.fn">` to the right `.tab-panel` of `index.html`. After editing, close and reopen the panel to reload it.

### Distributing a signed package (optional)

Same as MotionToolkit: sign the folder with Adobe's `ZXPSignCmd`, and never commit the `.p12`.

## 🤝 Contributing

### Clone the repo

The CEP extension is the `cep/` folder of the EditToolkit repository:

```bash
git clone https://github.com/huyla1903/EditToolkit.git
cd EditToolkit/cep
```

### Run it locally

Link your working copy into Premiere Pro (this also enables `PlayerDebugMode`):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Restart Premiere Pro and open **Window > Extensions > EditToolkit**. After each edit, close and reopen the panel. Host code is ExtendScript (ES3); see [`../CLAUDE.md`](../CLAUDE.md). The panel shell (`js/cep.js`, `install.ps1`/`install.bat`, `fonts/`, generic parts of `host/util.jsx` and `css/style.css`) is shared with [MotionToolkit](https://github.com/huyla1903/MotionToolkit), so a fix there probably belongs in both. Rename rules, scale maths and render naming are duplicated in [`../uxp/`](../uxp/); keep both in sync.

### Test your changes

There is no automated test suite. Test by hand in Premiere Pro 2022 or newer, on a copy of a project (Premiere has no undo groups, so a run can take many undo steps to revert):

1. Open a test project with a few bins, clips, a nested sequence and duplicate clips.
2. Open the panel, select the items in the Project panel (or open a sequence for Duplicate sequence), and click the changed tool's button.
3. Check the status bar at the bottom of the panel for the tool's message, with no error.
4. Check the result: bins and clip names in the Project panel, uses listed by Find uses, or the frame size and Motion > Scale / Position of clips in a duplicated sequence.
5. If something fails silently, open `http://localhost:8093` in Chrome while the panel is open and check the console. This needs the `.debug` file in the installed extension: a linked install has it, a copy install (`install.bat`) leaves it out, so link your working copy or copy `.debug` into the installed folder and restart Premiere Pro.

Say in the pull request which Premiere Pro version you tested in, or that the change has not been run in Premiere.

### Submit a pull request

If you'd like to contribute, please fork the repository and open a pull request to the `main` branch.
