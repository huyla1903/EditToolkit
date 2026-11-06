<#
.SYNOPSIS
    Installs the EditToolkit CEP extension for Premiere Pro (current user, Windows).

.DESCRIPTION
    1. Enables unsigned extensions (PlayerDebugMode=1 for CSXS 11-13).
    2. Links (default) or copies this folder into %APPDATA%\Adobe\CEP\extensions.
       A link means edits in this folder show up after reopening the panel.
    Same as MotionToolkit/install.ps1 with another extension id.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\install.ps1            # link (for development)
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Copy      # standalone copy (for colleagues)
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
#>
param(
    [switch]$Copy,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
$extensionsDir = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$target = Join-Path $extensionsDir 'com.lagiahuy.edittoolkit'

function Remove-Target {
    if (-not (Test-Path $target)) { return }
    $item = Get-Item $target -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        # Removes only the link, never the linked source folder.
        [IO.Directory]::Delete($target, $false)
    } else {
        Remove-Item $target -Recurse -Force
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
        Where-Object { $_.Name -notin @('install.ps1', 'install.bat', 'README.md') } |
        Copy-Item -Destination $target -Recurse
    Write-Host "Copied extension to $target"
} else {
    New-Item -ItemType Junction -Path $target -Target $source | Out-Null
    Write-Host "Linked $target -> $source"
}

Write-Host ''
Write-Host 'Restart Premiere Pro, then open Window > Extensions > EditToolkit.'
