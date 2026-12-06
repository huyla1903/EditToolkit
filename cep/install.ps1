<#
.SYNOPSIS
    Installs the EditToolkit CEP extension for Premiere Pro (current user, Windows).

.DESCRIPTION
    1. Enables unsigned extensions (PlayerDebugMode=1 for CSXS 11-13).
    2. Links (default) or copies this folder into %APPDATA%\Adobe\CEP\extensions.
       A link means edits in this folder show up after reopening the panel.
       A copy is always fresh: the previous install is removed first, so files from
       older versions do not linger, and development files are left out.
    Same as MotionToolkit/install.ps1 with another extension id, minus its cleanup of
    old After Effects ScriptUI scripts.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\install.ps1            # link (for development)
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Copy      # standalone copy (for colleagues)
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall

.NOTES
    @title        EditToolkit installer
    @version      0.2.1
    @author       La Gia Huy
    @since        2026-11-05
    @updated      2026-12-06
    @engine       Windows PowerShell 5.1
    @target       Windows; Premiere Pro 2022+ (CEP)
    @about        Installs the EditToolkit CEP extension for Premiere Pro (current user).
                  Copy installs are fresh (old files removed, dev files left out).
    @changelog    0.1.0  Link or copy install, PlayerDebugMode, uninstall.
                  0.2.0  Clear message when files are in use; dev files (.debug, .git*, installer,
                         README) not copied.
                  0.2.1  Mac files (install.command, package_mac.py) not copied.
#>
param(
    [switch]$Copy,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
$extensionsDir = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$target = Join-Path $extensionsDir 'com.lagiahuy.edittoolkit'

# Files and folders in this folder that are only for development.
$devOnly = @('install.ps1', 'install.bat', 'install.command', 'package_mac.py', 'README.md', '.debug', '.git', '.gitignore', '.gitattributes', '.vscode')

function Remove-Target {
    if (-not (Test-Path $target)) { return }
    $item = Get-Item $target -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        # Removes only the link, never the linked source folder.
        [IO.Directory]::Delete($target, $false)
        return
    }
    try {
        Remove-Item $target -Recurse -Force
    } catch {
        throw "Could not remove the previous install at $target (a file is in use). Close Premiere Pro and run the installer again. ($($_.Exception.Message))"
    }
}

if ($Uninstall) {
    Remove-Target
    Write-Host "Removed $target"
    Write-Host "PlayerDebugMode registry values were left in place (other extensions may rely on them)."
    return
}

foreach ($version in 11..13) {
    $key = "HKCU:\Software\Adobe\CSXS.$version"
    if (-not (Test-Path $key)) {
        New-Item -Path $key -Force | Out-Null
    }
    New-ItemProperty -Path $key -Name 'PlayerDebugMode' -Value '1' -PropertyType String -Force | Out-Null
}
Write-Host 'Enabled PlayerDebugMode for CSXS 11-13.'

if (-not (Test-Path $extensionsDir)) {
    New-Item -ItemType Directory -Path $extensionsDir -Force | Out-Null
}
Remove-Target

if ($Copy) {
    New-Item -ItemType Directory -Path $target | Out-Null
    Get-ChildItem -Path $source -Force |
        Where-Object { $_.Name -notin $devOnly } |
        Copy-Item -Destination $target -Recurse
    Write-Host "Copied extension to $target"
} else {
    New-Item -ItemType Junction -Path $target -Target $source | Out-Null
    Write-Host "Linked $target -> $source"
}

Write-Host ''
Write-Host 'Restart Premiere Pro, then open Window > Extensions > EditToolkit.'
