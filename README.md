# EditToolkit (Premiere Pro)

A dockable Premiere Pro panel for project housekeeping: find where a clip is used, clean up and reduce the project, replace duplicate clips, batch rename, duplicate a sequence at another frame size, and send sequences to Media Encoder with consistent file names.

It comes in two versions with the same tools:

| | [`cep/`](cep/) | [`uxp/`](uxp/) |
|---|---|---|
| Platform | CEP panel + ExtendScript | UXP plugin (Adobe's newer platform) |
| Premiere Pro | 2022 or newer, Windows and macOS | 26.0 or newer |
| Undo | Every change is its own undo step | Rename is one step; Cleanup and Duplicate a few |
| Install | Double-click `install.bat` / `install.command` | UXP Developer Tool, or a packaged `.ccx` |
| Status | In use | Not yet run in Premiere |

Use `cep/` today. `uxp/` is the port for when Adobe retires CEP in Premiere Pro; its README lists the differences.

## 🚀 Quick Start

1. Double-click `cep/install.bat` (Windows), or on a Mac `install.command` from the zip described in [cep/README.md](cep/README.md#install-macos).
2. Restart Premiere Pro.
3. Open **Window > Extensions > EditToolkit** and dock it.

See [cep/README.md](cep/README.md) and [uxp/README.md](uxp/README.md) for the tools, installation options and development.

## 🤝 Contributing

```bash
git clone https://github.com/huyla1903/EditToolkit.git
```

The two versions duplicate the rename rules, scale maths and render naming, so a change to one usually belongs in the other too. Test by hand in Premiere Pro as described in each README, and say in the pull request which version of Premiere you tested in.

The After Effects counterpart is [MotionToolkit](https://github.com/huyla1903/MotionToolkit).

## License

[MIT](LICENSE). The DM Sans and DM Mono fonts in `cep/fonts/` are under the SIL Open Font License (`cep/fonts/OFL-*.txt`).
