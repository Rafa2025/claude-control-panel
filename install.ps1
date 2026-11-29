# Install Claude Control Panel as a desktop app on Windows.
#   powershell -ExecutionPolicy Bypass -File install.ps1              install, or update after a git pull
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall   remove the shortcuts and stop the server
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$Dir = $PSScriptRoot
$Name = 'Claude Control Panel'
$Shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) "$Name.lnk"),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) "$Name.lnk")
)

& (Join-Path $Dir 'scripts\stop.ps1') | Out-Null

if ($Uninstall) {
  $Shortcuts | Where-Object { Test-Path $_ } | Remove-Item
  Write-Host "Removed the $Name shortcuts. Your .claude config and data\backups were not touched."
  exit 0
}

# --- requirements ---
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 18 or newer is required: https://nodejs.org' }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 18) { throw "Node.js 18 or newer is required (found $(node -v))." }
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Host "! The claude CLI isn't on your PATH. The panel still opens, but AI features and plugin actions need Claude Code: https://claude.com/claude-code"
}

# --- build ---
Write-Host 'Installing dependencies...'
Push-Location $Dir; npm ci --no-audit --no-fund --loglevel=error; if ($LASTEXITCODE) { throw 'npm ci failed' }; Pop-Location
Push-Location (Join-Path $Dir 'client'); npm ci --no-audit --no-fund --loglevel=error; if ($LASTEXITCODE) { throw 'npm ci (client) failed' }; Pop-Location
Write-Host 'Building...'
Push-Location $Dir; npm run build --silent | Out-Null; if ($LASTEXITCODE) { throw 'build failed' }; Pop-Location

# --- shortcuts (Start menu + Desktop) ---
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $Shortcuts) {
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = (Get-Command powershell).Source
  $lnk.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dir\scripts\launch.ps1`""
  $lnk.WorkingDirectory = $Dir
  $lnk.IconLocation = "$Dir\client\public\icon.ico"
  $lnk.Description = 'See and manage your Claude Code setup'
  $lnk.Save()
}

Write-Host "Installed. Open '$Name' from the Start menu or your Desktop."
Write-Host '  Stop the server: scripts\stop.ps1   |   Remove: install.ps1 -Uninstall'
& (Join-Path $Dir 'scripts\launch.ps1')
