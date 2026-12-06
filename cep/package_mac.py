#!/usr/bin/env python3
"""
@title        Toolkit Mac package builder
@version      0.1.0
@author       La Gia Huy
@since        2026-12-06
@updated      2026-12-06
@engine       Python 3
@target       Windows/macOS; MotionToolkit / EditToolkit CEP extensions (standard library only)
@about        Builds <Name>_<version>_mac.zip in your Downloads folder for colleagues on a Mac:
              the extension folder without dev files, install.command with LF line endings
              and the executable bit (a plain Windows zip loses both, and then double-click
              fails), plus "How to install on Mac.txt". Name, version and host app are read
              from CSXS/manifest.xml, so the same file works in MotionToolkit and EditToolkit.
              Never overwrites an existing zip (adds _v2, _v3, ...).
"""
import re
import sys
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent

# Same dev-only list as install.ps1 / install.command, plus the Windows installer.
EXCLUDE = {
    "install.ps1", "install.bat", "package_mac.py", "README.md",
    ".debug", ".git", ".gitignore", ".gitattributes", ".vscode",
    "__pycache__", ".DS_Store", "Thumbs.db", "desktop.ini",
}

HOST_APPS = {"AEFT": "After Effects", "PPRO": "Premiere Pro"}

HOW_TO = """Install {name} on a Mac
{rule}

1. Quit {app}.
2. Double-click "install.command" in this folder.
   A Terminal window opens. When it says "Done", press Return to close it.
3. Start {app} and open Window > Extensions > {name}.

To update later, do the same with the new version.


If the Mac refuses to open install.command
------------------------------------------
("cannot be opened", "unidentified developer" or "Apple could not verify"):

- macOS 15 or newer: click Done, open System Settings > Privacy & Security,
  scroll down, click "Open Anyway" next to install.command, then confirm.
- macOS 14 or older: right-click install.command > Open > Open.

If it still does not work: open Terminal (Applications > Utilities), type
    bash
and a space, drag install.command into the Terminal window, and press Return.


Uninstall
---------
Open Terminal, type  bash  and a space, drag install.command into the window,
type a space and  --uninstall  and press Return.
"""


def read_manifest():
    text = (HERE / "CSXS" / "manifest.xml").read_text(encoding="utf-8")
    name = re.search(r'ExtensionBundleName="([^"]+)"', text)
    version = re.search(r'ExtensionBundleVersion="([^"]+)"', text)
    host = re.search(r'<Host\s+Name="([^"]+)"', text)
    if not (name and version and host):
        sys.exit("CSXS/manifest.xml has no ExtensionBundleName, ExtensionBundleVersion or Host Name.")
    return name.group(1), version.group(1), HOST_APPS.get(host.group(1), host.group(1))


def output_path(name, version):
    folder = Path.home() / "Downloads"
    if not folder.is_dir():
        folder = Path.home()
    base = "{}_{}_mac".format(name, version)
    path = folder / (base + ".zip")
    n = 2
    while path.exists():
        path = folder / "{}_v{}.zip".format(base, n)
        n += 1
    return path


def add_file(archive, arcname, data, mtime, executable=False):
    info = zipfile.ZipInfo(arcname, date_time=time.localtime(max(mtime, 315532800))[:6])
    info.create_system = 3  # Unix, so macOS Archive Utility applies the mode bits below
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(info, data)


def main():
    name, version, app = read_manifest()
    if not (HERE / "install.command").is_file():
        sys.exit("install.command is missing next to this script.")
    out = output_path(name, version)
    count = 0
    with zipfile.ZipFile(out, "w") as archive:
        for path in sorted(HERE.rglob("*")):
            rel = path.relative_to(HERE)
            if not path.is_file() or any(part in EXCLUDE for part in rel.parts):
                continue
            data = path.read_bytes()
            executable = path.suffix == ".command"
            if executable:
                data = data.replace(b"\r\n", b"\n")
            add_file(archive, "{}/{}".format(name, rel.as_posix()), data, path.stat().st_mtime, executable)
            count += 1
        note = HOW_TO.format(name=name, app=app, rule="=" * len("Install {} on a Mac".format(name)))
        add_file(archive, "{}/How to install on Mac.txt".format(name), note.encode("utf-8"), time.time())
    print("Packed {} files into {}".format(count + 1, out))
    print("Send this zip to Mac users: they unzip it and double-click install.command.")


if __name__ == "__main__":
    main()
