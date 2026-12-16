@echo off
rem Stops the Eclair Proxy Bridge and removes it (including saved proxies).
echo This stops the Eclair Proxy Bridge and deletes %LOCALAPPDATA%\EclairProxyBridge,
echo including the saved proxies. Eclair's own saved leads are not touched.
choice /m "Continue"
if errorlevel 2 exit /b
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*bridge.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Eclair Proxy Bridge.vbs" 2>nul
timeout /t 1 >nul
rmdir /s /q "%LOCALAPPDATA%\EclairProxyBridge"
echo Eclair Proxy Bridge removed.
pause
