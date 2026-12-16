<#
  Eclair Proxy Bridge - installer for Windows
  ===========================================
  Run it by double-clicking setup_bridge.bat (next to this file).

  What it does:
    1. Finds Python 3.8+ (offers to install it with winget if missing)
    2. Installs the bridge to %LOCALAPPDATA%\EclairProxyBridge
    3. Keeps saved proxies when re-run (updates bridge.py only)
    4. Makes the bridge start automatically with Windows (hidden)
    5. Starts it now and checks that it answers

  Safe to run again at any time (e.g. after an Eclair update).
#>
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'EclairProxyBridge'),
  [switch]$NoStart,
  [switch]$NoStartup
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$adminPort = 8079

function Write-Step($n, $text) { Write-Host ""; Write-Host "[$n/6] $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "      OK  $text" -ForegroundColor Green }
function Write-Warn2($text) { Write-Host "      !!  $text" -ForegroundColor Yellow }
function Fail($text) { Write-Host ""; Write-Host "  FAILED: $text" -ForegroundColor Red; Write-Host ""; exit 1 }

function Test-Python($exe, [string[]]$prefix = @()) {
  try {
    $out = & $exe @prefix -c "import sys; print('%d.%d|%s' % (sys.version_info[0], sys.version_info[1], sys.executable))" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }
    $ver, $path = "$out".Trim().Split('|', 2)
    $major, $minor = $ver.Split('.') | ForEach-Object { [int]$_ }
    if ($major -lt 3 -or ($major -eq 3 -and $minor -lt 8)) { return $null }
    if ($path -like '*\WindowsApps\*') { return $null }   # Microsoft Store stub, not real Python
    return @{ Version = $ver; Path = $path }
  } catch { return $null }
}

function Find-Python {
  $candidates = @()
  if (Get-Command py -ErrorAction SilentlyContinue) { $candidates += ,@('py', @('-3')) }
  if (Get-Command python -ErrorAction SilentlyContinue) { $candidates += ,@('python', @()) }
  foreach ($root in @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles\Python*", "${env:ProgramFiles(x86)}\Python*")) {
    Get-ChildItem -Path $root -Filter python.exe -Recurse -Depth 2 -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending | ForEach-Object { $candidates += ,@($_.FullName, @()) }
  }
  foreach ($c in $candidates) {
    $found = Test-Python $c[0] $c[1]
    if ($found) { return $found }
  }
  return $null
}

Write-Host ""
Write-Host "  Eclair Proxy Bridge setup" -ForegroundColor White
Write-Host "  -------------------------"

# ---------------------------------------------------------------- 1. Python
Write-Step 1 'Checking Python'
$python = Find-Python
if (-not $python) {
  Write-Warn2 'Python 3.8 or newer is not installed.'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    $answer = Read-Host '      Install Python 3.12 now with winget (free, from python.org)? [Y/N]'
    if ($answer -match '^[Yy]') {
      winget install -e --id Python.Python.3.12 --scope user
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine')
      $python = Find-Python
    }
  }
  if (-not $python) {
    Write-Host ''
    Write-Host '      Install Python yourself, then run this setup again:' -ForegroundColor Yellow
    Write-Host '        1. Open https://www.python.org/downloads/ and download Python 3.12 or newer'
    Write-Host '        2. In the installer, tick "Add python.exe to PATH", then click Install Now'
    Start-Process 'https://www.python.org/downloads/'
    Fail 'Python is required.'
  }
}
$pythonw = Join-Path (Split-Path $python.Path) 'pythonw.exe'
if (-not (Test-Path $pythonw)) { Fail "pythonw.exe not found next to $($python.Path)" }
Write-Ok "Python $($python.Version) at $($python.Path)"

# ---------------------------------------------------------------- 2. Files
Write-Step 2 "Installing to $InstallDir"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -Force (Join-Path $here 'bridge.py') (Join-Path $InstallDir 'bridge.py')

$config = Join-Path $InstallDir 'config.json'
$legacy = Join-Path $env:USERPROFILE 'eclair-proxy-bridge\config.json'
if (Test-Path $config) {
  Write-Ok 'Kept your saved proxies (config.json)'
} elseif (Test-Path $legacy) {
  Copy-Item $legacy $config
  Write-Ok "Moved saved proxies from $legacy"
} else {
  $json = '{ "listen_host": "127.0.0.1", "admin_port": 8079, "first_port": 8081, "allowed_extension_origins": [], "proxies": [] }'
  [IO.File]::WriteAllText($config, $json, (New-Object Text.UTF8Encoding $false))
  Write-Ok 'Created an empty proxy list (add proxies from Eclair''s side panel)'
}

# Helper scripts with this PC's Python path
$vbs = @"
' Starts the Eclair Proxy Bridge in the background (no window).
Set shell = CreateObject("WScript.Shell")
shell.Run """$pythonw"" -I ""$InstallDir\bridge.py""", 0, False
"@
Set-Content -Path (Join-Path $InstallDir 'start_bridge.vbs') -Value $vbs -Encoding ASCII

$stop = @"
@echo off
rem Stops the Eclair Proxy Bridge.
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { `$_.CommandLine -like '*bridge.py*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force }"
echo Eclair Proxy Bridge stopped.
timeout /t 2 >nul
"@
Set-Content -Path (Join-Path $InstallDir 'stop_bridge.bat') -Value $stop -Encoding ASCII

$restart = @"
@echo off
rem Restarts the Eclair Proxy Bridge in the background.
call "%~dp0stop_bridge.bat"
wscript "%~dp0start_bridge.vbs"
timeout /t 3 >nul
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri http://127.0.0.1:$adminPort/status -Headers @{ 'X-Eclair-Bridge' = '1' } -TimeoutSec 5 | Out-Null; Write-Host 'Eclair Proxy Bridge is running.' -ForegroundColor Green } catch { Write-Host 'Bridge did not start. See bridge.log in this folder.' -ForegroundColor Red }"
pause
"@
Set-Content -Path (Join-Path $InstallDir 'restart_bridge.bat') -Value $restart -Encoding ASCII

$test = @"
@echo off
rem Tests every saved proxy and shows its exit IP.
"$($python.Path)" -I "%~dp0bridge.py" --test
pause
"@
Set-Content -Path (Join-Path $InstallDir 'test_proxies.bat') -Value $test -Encoding ASCII
Write-Ok 'Copied bridge.py and created start / stop / restart / test scripts'

# ---------------------------------------------------------------- 3. Permissions
Write-Step 3 'Protecting the folder (proxy passwords)'
try {
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  # Lock the folder itself, then make every file inherit from it.
  & icacls $InstallDir /inheritance:r /grant:r "${me}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls exit code $LASTEXITCODE" }
  & icacls (Join-Path $InstallDir '*') /reset /T /Q | Out-Null
  $null = Get-Content (Join-Path $InstallDir 'config.json') -TotalCount 1   # must still be readable
  Write-Ok "Only $me, SYSTEM and Administrators can read it"
} catch {
  Write-Warn2 "Could not change folder permissions: $($_.Exception.Message)"
}

# ---------------------------------------------------------------- 4. Auto-start
Write-Step 4 'Auto-start with Windows'
if ($NoStartup) {
  Write-Warn2 'Skipped (-NoStartup)'
} else {
  $startupDir = [Environment]::GetFolderPath('Startup')
  if (-not $startupDir) { Fail 'Could not find the Windows Startup folder.' }
  $startupFile = Join-Path $startupDir 'Eclair Proxy Bridge.vbs'
  Copy-Item -Force (Join-Path $InstallDir 'start_bridge.vbs') $startupFile
  Write-Ok "Added to the Startup folder"
}

# ---------------------------------------------------------------- 5. Start
Write-Step 5 'Starting the bridge'
if ($NoStart) {
  Write-Warn2 'Skipped (-NoStart)'
} else {
  Get-CimInstance Win32_Process -Filter "Name like 'python%'" |
    Where-Object { $_.CommandLine -like '*bridge.py*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
  Start-Process -FilePath $pythonw -ArgumentList '-I', "`"$InstallDir\bridge.py`"" -WindowStyle Hidden
  Write-Ok 'Started in the background'
}

# ---------------------------------------------------------------- 6. Verify
Write-Step 6 'Checking'
if ($NoStart) {
  Write-Warn2 'Skipped (-NoStart)'
} else {
  $status = $null
  for ($i = 0; $i -lt 10 -and -not $status; $i++) {
    Start-Sleep -Milliseconds 700
    try { $status = Invoke-RestMethod -Uri "http://127.0.0.1:$adminPort/status" -Headers @{ 'X-Eclair-Bridge' = '1' } -TimeoutSec 3 } catch { }
  }
  if (-not $status) { Fail "The bridge did not answer. See $InstallDir\bridge.log" }
  Write-Ok "Bridge $($status.version) is running with $(@($status.proxies).Count) saved proxies"
}

Write-Host ""
Write-Host "  Setup complete." -ForegroundColor Green
Write-Host "  Next: open Eclair's side panel > Yelp Session > Proxies & captcha log,"
Write-Host "        paste your proxies and click 'Save & test'."
Write-Host ""
