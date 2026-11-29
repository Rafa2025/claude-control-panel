# Stop the Claude Control Panel server started by the shortcut.
$PidFile = Join-Path (Split-Path -Parent $PSScriptRoot) 'data\server.pid'
if (Test-Path $PidFile) {
  $p = Get-Process -Id (Get-Content $PidFile) -ErrorAction SilentlyContinue
  if ($p) { Stop-Process -Id $p.Id; Write-Host 'Stopped Claude Control Panel.' } else { Write-Host 'Claude Control Panel is not running.' }
  Remove-Item $PidFile
} else { Write-Host 'Claude Control Panel is not running.' }
