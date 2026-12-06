$RootDir = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $RootDir 'storage\desktop-server.pid'
if (Test-Path $PidFile) {
  $pidVal = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
  if ($pidVal -match '^\d+$') {
    Stop-Process -Id ([int]$pidVal) -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
