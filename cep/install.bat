@echo off
rem Installs the EditToolkit Premiere Pro extension by running install.ps1.
rem   install.bat            link this folder (edits apply after reopening the panel)
rem   install.bat -Copy      standalone copy, e.g. for colleagues
rem   install.bat -Uninstall remove the extension
rem Double-clicking installs a standalone copy.

setlocal
set "ARGS=%*"
if "%ARGS%"=="" set "ARGS=-Copy"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %ARGS%
if errorlevel 1 (
    echo.
    echo Installation failed.
) else (
    echo.
    echo Done. Close Premiere Pro if it is open, then start it again.
)

echo.
pause
