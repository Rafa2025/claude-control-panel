# Start Claude Control Panel if it isn't running, then open it in the browser.
# Used by the shortcut that install.ps1 creates.
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $PSScriptRoot
$Url = 'http://localhost:4310'
$Data = Join-Path $Dir 'data'

function Test-Up {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "$Url/api/session" | Out-Null; $true } catch { $false }
}

if (-not (Test-Up)) {
  New-Item -ItemType Directory -Force $Data | Out-Null
  $p = Start-Process node -ArgumentList 'server/index.js' -WorkingDirectory $Dir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $Data 'server.log') -RedirectStandardError (Join-Path $Data 'server.err.log')
  Set-Content (Join-Path $Data 'server.pid') $p.Id
  for ($i = 0; $i -lt 60 -and -not (Test-Up); $i++) { Start-Sleep -Milliseconds 250 }
}

if (-not (Test-Up)) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("Claude Control Panel did not start. See $Data\server.err.log", 'Claude Control Panel') | Out-Null
  exit 1
}
Start-Process $Url
