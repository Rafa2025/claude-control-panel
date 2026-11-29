# Install Claude Control Panel as a desktop app on Windows.
#   powershell -ExecutionPolicy Bypass -File install.ps1              install, or update after a git pull
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall   remove the app (keeps your backups)
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$Dir = $PSScriptRoot
$Name = 'Claude Control Panel'
$Exe = 'claude-control-panel'
$AppDir = Join-Path $env:LOCALAPPDATA "Programs\$Name"
$UserData = Join-Path $env:APPDATA $Name
$Shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) "$Name.lnk"),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) "$Name.lnk")
)

# A running copy would lock its files.
Get-Process $Exe -ErrorAction SilentlyContinue | Stop-Process -Force

if ($Uninstall) {
  $Shortcuts | Where-Object { Test-Path $_ } | Remove-Item
  if (Test-Path $AppDir) { Remove-Item -Recurse -Force $AppDir }
  Write-Host "Removed the $Name app. Your .claude config and backups ($UserData\data) were kept."
  exit 0
}

# --- requirements ---
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 18 or newer is required to build the app: https://nodejs.org' }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 18) { throw "Node.js 18 or newer is required (found $(node -v))." }
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  Write-Host "! The claude CLI isn't on your PATH. The panel still opens, but AI features and plugin actions need Claude Code: https://claude.com/claude-code"
}

function Invoke-Step($what, [scriptblock]$cmd) {
  $out = & $cmd 2>&1
  if ($LASTEXITCODE) { $out | Write-Host; throw "$what failed" }
}

# --- build ---
Write-Host 'Installing dependencies...'
Push-Location $Dir
try {
  Invoke-Step 'npm ci' { npm ci --no-audit --no-fund --loglevel=error }
  Invoke-Step 'npm ci (client)' { npm ci --prefix client --no-audit --no-fund --loglevel=error }
  Write-Host 'Building...'
  Invoke-Step 'Build' { npm run build }

  # --- package as a desktop app (Electron) ---
  Write-Host 'Packaging the app...'
  $Out = Join-Path $env:TEMP "ccp-build-$PID"
  Invoke-Step 'Packaging' {
    npx --no-install electron-packager . $Name --executable-name=$Exe --icon=client/public/icon.ico `
      --out=$Out --overwrite --quiet '--ignore=^/(client/(?!dist)|test|scripts|data|install\.|README|\.claude|\.git)'
  }
} finally { Pop-Location }
$Built = Get-ChildItem $Out -Directory | Select-Object -First 1

# --- install ---
if (Test-Path $AppDir) { Remove-Item -Recurse -Force $AppDir }
New-Item -ItemType Directory -Force (Split-Path $AppDir) | Out-Null
Move-Item $Built.FullName $AppDir
Remove-Item -Recurse -Force $Out

New-Item -ItemType Directory -Force (Join-Path $UserData 'data') | Out-Null
# First install: bring along backups and state from running in the clone.
$Marker = Join-Path $UserData 'data\.migrated'
if ((Test-Path (Join-Path $Dir 'data')) -and -not (Test-Path $Marker)) {
  Copy-Item -Recurse -Force (Join-Path $Dir 'data\*') (Join-Path $UserData 'data')
}
New-Item -ItemType File -Force $Marker | Out-Null
# No BOM: Windows PowerShell's UTF8 encoding would add one and break JSON.parse.
[IO.File]::WriteAllText((Join-Path $UserData 'env.json'), (@{ PATH = $env:PATH } | ConvertTo-Json))

# --- shortcuts (Start menu + Desktop) ---
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $Shortcuts) {
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = Join-Path $AppDir "$Exe.exe"
  $lnk.WorkingDirectory = $AppDir
  $lnk.Description = 'See and manage your Claude Code setup'
  $lnk.Save()
}

Write-Host "Installed. Open '$Name' from the Start menu or your Desktop."
Write-Host '  Close the window to quit (that also stops its server). Remove it with: install.ps1 -Uninstall'
Start-Process (Join-Path $AppDir "$Exe.exe")
