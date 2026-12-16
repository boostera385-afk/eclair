@echo off
rem Double-click to install or update the Eclair Proxy Bridge.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_bridge.ps1" %*
pause
