# EditToolkit

Premiere Pro panel in two versions: `cep/` (CEP + ExtendScript) and `uxp/` (UXP).

## Layout

- `cep/`: CEP extension (HTML panel + ExtendScript host modules). Same panel shell as [MotionToolkit](../MotionToolkit/) (a separate repo); host functions return `{ ok, warn, message, data }` and are called through `ET.run("module.fn", [args])`. Shared project-tree helpers live in `host/project.jsx`. Version in `host/main.jsx` and `CSXS/manifest.xml`.
- `uxp/`: UXP plugin (modern async JS on `require("premierepro")`, no ExtendScript, so the ES3 rules don't apply). Mutations go through `ET.transact` (lockedAccess + executeTransaction = one undo step). UXP supports only part of CSS and the DOM: no grid, no `@font-face`, no `dataset`. Version in `manifest.json`.
- The installers copy or link the whole `cep/` folder into the CEP extensions folder, so keep everything the CEP panel needs inside `cep/` and nothing else there.
- **Keep both versions in sync**: rename rules, bin names, scale maths and the render naming/CSV logic are duplicated between `cep/host/` and `uxp/js/`. Change both and test both.
- Shared shell with MotionToolkit: `cep/js/cep.js`, `cep/install.*`, `cep/package_mac.py`, `cep/fonts/` and the generic parts of `cep/host/util.jsx` and `cep/css/style.css`. A fix there probably belongs in MotionToolkit too.
- `cep/fonts/`: DM Sans and DM Mono under the SIL Open Font License; keep the `OFL-*.txt` files next to them.

## Rules for cep/ .jsx code

- **ES3 only.** No `let`/`const`, arrow functions, template literals, `forEach`/`map`/`filter`/`reduce` on arrays without a polyfill, `JSON` unless included, `String.prototype.trim`. Declare `var`s at the top of functions.
- Premiere collections are **0-based** (`bin.children[i]`, `sequence.videoTracks[i]`, `track.clips[i]`), project items have no parent property, and there are **no undo groups**: every change is its own undo step.
- Host code returns a status object instead of alerting. No success alerts.
- On a behavior change bump the version (`0.x.y`) in `cep/host/main.jsx` + `cep/CSXS/manifest.xml`, or in `uxp/manifest.json`, plus `@updated` in the changed module headers (short header form).

## Testing

No automated tests. Run it in Premiere Pro (each README's "Test your changes"). The UXP version has not been run in Premiere yet. Say so when a change has not been run.

## Sensitive content

- No client names, job numbers, server paths or client folder lists in code, docs or commit messages: this repo may be made public.
- Never commit ZXP signing certificates (`*.p12`) or their passwords.
