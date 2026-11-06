# EditToolkit (Premiere Pro extension)

A dockable CEP panel for Premiere Pro, built like [`../MotionToolkit/`](../MotionToolkit/): same
panel shell, styling and `{ ok, warn, message, data }` host protocol, with Premiere host modules.

| Section | Ported from |
| --- | --- |
| Find uses (Project tab) | New: the reverse of Premiere's Reveal in Project |
| Cleanup (Project tab) | `MotionToolkit/host/cleanup.jsx` (from `OCD_v3.2.jsx`) |
| Replace clips (Project tab) | `MotionToolkit/host/replaceItems.jsx` |
| Duplicate sequence (Sequence tab) | Duplicate Comp in `MotionToolkit/host/expression.jsx` |
| Rename | `MotionToolkit/host/renamer.jsx` + `_archive/BatchRename_Premiere_v1.1.jsx` |

The MotionToolkit Expression, Find & Replace Expressions, Presets and Reset tools have no
Premiere counterpart here.

Requires Premiere Pro 2022 or newer. Auto Reframe needs Premiere's Auto Reframe feature (2020+).

## Install (Windows)

Double-click `install.bat`. This installs a standalone copy, so the folder can be deleted afterwards.
`install.bat -Uninstall` removes the extension. To link instead of copying, run `install.ps1` directly:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1          # link this folder (edits apply live)
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Copy    # standalone copy, e.g. for colleagues
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

Restart Premiere Pro, then open **Window > Extensions > EditToolkit** and dock it.

## Layout

```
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

To add a tool, create `host/myTool.jsx` (`ET.myTool = {...}`), add it to `MODULES` in
`host/main.jsx`, and add `<button data-cmd="myTool.fn">` to the right `.tab-panel` of `index.html`.
After editing, close and reopen the panel to reload it.

## Differences from After Effects

- **No undo groups.** Premiere's ExtendScript has no `beginUndoGroup`, so every rename, move or
  property change is its own undo step. Use Preview before Rename, and save before Reduce.
- **0-based collections**: `bin.children[i]`, `sequence.videoTracks[i]`, `track.clips[i]`.
- **No parent property** on project items: `host/project.jsx` walks the tree from the root.
- **Selection** comes from `app.getCurrentProjectViewSelection()` (the last active Project panel),
  falling back to every open project view.

## Tool notes

- **Find uses** lists every use of the clips or sequences selected in the Project panel, across
  all sequences (video and audio tracks, up to 500 uses). Clicking a use opens that sequence, puts
  the playhead on the clip and selects it. *Select in active* selects every use in the sequence
  open in the Timeline. The scripting API cannot change a timeline clip's source, so replacing is
  done with Premiere's own **Alt-drag** of the new item onto the selected clip, or
  **Replace With Clip > From Bin**. Both keep effects, keyframes and duration. Uses inside a nested
  sequence are listed under that nested sequence, not under the sequences that contain it.
- **Cleanup** sorts into `01 Sequences` (sequences not used in another sequence), `02 Nested`,
  `Footage/<file extension>` and `Generated` (titles, mattes, adjustment layers, bars and tone).
  Existing root bins with these names are reused; bins left empty are deleted. It first runs
  Premiere's Consolidate Duplicates, except with *Keep selection in place*.
  The scripting API cannot delete a clip, so *Remove unused clips* and *Reduce to selection* move
  the items into a temporary bin and delete that bin. Usage is read from the clips on the tracks
  of every sequence; clips used only inside a merged clip look unused.
- **Replace clips** cannot swap a clip's source in a sequence (no API for it). It relinks each
  selected duplicate to the original's file (`changeMediaPath`), then runs Consolidate Duplicates,
  which merges them and points the sequences at one clip. Clips with different in/out points may
  stay as separate items, but they play the original's media. Sequences and generated media are skipped.
- **Duplicate sequence** works on the sequence selected in the Project panel, or else the active
  one. Max/Min clone the sequence, set the new frame size and multiply Motion > Scale (and Scale
  Width) of every video clip by the cover/contain factor; Position offsets from the centre are
  scaled too, keyframes included. Not yet checked: clips with *Scale to Frame Size* turned on
  may also be rescaled by Premiere itself and come out scaled twice, so check them.
  Auto Reframe uses Premiere's own reframing at the new aspect ratio.
- **Rename**: line N of Find pairs with line N of Replace with; `*` and `?` are wildcards. Then
  prefix/suffix, then `_01`-style numbering in Project panel order.

## Distributing a signed package (optional)

Same as MotionToolkit: sign the folder with Adobe's `ZXPSignCmd`, and never commit the `.p12`.
