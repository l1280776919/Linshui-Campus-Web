@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "SITE=%~dp0docs\index.html"
if not exist "%SITE%" (
    echo Missing docs\index.html. Keep the entire site together.
    exit /b 1
)
if /I "%~1"=="-DryRun" (
    echo "%SITE%"
    exit /b 0
)
start "" "%SITE%"
