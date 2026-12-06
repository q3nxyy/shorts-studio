$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
$StorageDir = Join-Path $RootDir 'storage'
$PidFile = Join-Path $StorageDir 'desktop-server.pid'
$LogFile = Join-Path $StorageDir 'desktop-server.log'
$ProfileDir = Join-Path $StorageDir '.app-profile'
$HealthUrl = 'http://localhost:3001/api/health'
$AppUrl = 'http://localhost:3001/'

if (-not (Test-Path $StorageDir)) { New-Item -ItemType Directory -Path $StorageDir -Force | Out-Null }

function Test-ServerUp {
  try {
    $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

# Build dist/ if missing or stale compared to src/App.tsx
$distIndex = Join-Path $RootDir 'dist\index.html'
$srcApp = Join-Path $RootDir 'src\App.tsx'
$needsBuild = -not (Test-Path $distIndex)
if (-not $needsBuild -and (Test-Path $srcApp)) {
  if ((Get-Item $srcApp).LastWriteTime -gt (Get-Item $distIndex).LastWriteTime) {
    $needsBuild = $true
  }
}
if ($needsBuild) {
  Push-Location $RootDir
  try {
    & npm.cmd run build | Out-Null
  } finally {
    Pop-Location
  }
}

# Start backend silently if not already listening (shared with web version)
if (-not (Test-ServerUp)) {
  $nodeBin = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $nodeBin) { $nodeBin = 'C:\Program Files\nodejs\node.exe' }

  $proc = Start-Process -FilePath $nodeBin `
    -ArgumentList 'server/index.js' `
    -WorkingDirectory $RootDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $LogFile `
    -RedirectStandardError (Join-Path $StorageDir 'desktop-server.err.log') `
    -PassThru

  Set-Content -Path $PidFile -Value $proc.Id -Encoding ASCII

  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-ServerUp) { $ready = $true; break }
  }
  if (-not $ready) {
    [System.Windows.Forms.MessageBox]::Show("Не удалось запустить сервер Shorts Studio. Проверьте лог: $LogFile", "Shorts Studio") | Out-Null
    exit 1
  }
}

# Find Chrome or Edge to open standalone app window (--app mode)
$browserCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$browser = $browserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($browser) {
  Start-Process -FilePath $browser -ArgumentList @(
    "--app=$AppUrl",
    "--user-data-dir=$ProfileDir",
    "--window-size=1480,920",
    "--no-first-run"
  )
} else {
  Start-Process $AppUrl
}
