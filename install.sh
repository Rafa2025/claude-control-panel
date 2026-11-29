#!/usr/bin/env bash
# Install Claude Control Panel as a desktop app on macOS or Linux.
#   ./install.sh               install, or update after a git pull
#   ./install.sh --stop        stop the running server
#   ./install.sh --uninstall   remove the app (keeps your backups)
# On Windows use install.ps1.
#
# The app runs from a copy outside this clone (APP_HOME): macOS blocks apps from
# reading Documents/Desktop/Downloads, where clones often live.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="Claude Control Panel"
MAC_APP="$HOME/Applications/$NAME.app"
LINUX_DESKTOP="$HOME/.local/share/applications/claude-control-panel.desktop"
LINUX_ICON="$HOME/.local/share/icons/hicolor/scalable/apps/claude-control-panel.svg"

fail() { echo "✖ $*" >&2; exit 1; }

case "$(uname -s)" in
  Darwin) OS=mac; APP_HOME="$HOME/Library/Application Support/$NAME" ;;
  Linux) OS=linux; APP_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/claude-control-panel" ;;
  *) fail "Unsupported OS. On Windows run: powershell -ExecutionPolicy Bypass -File install.ps1" ;;
esac

stop_server() { [ -x "$APP_HOME/scripts/stop.sh" ] && "$APP_HOME/scripts/stop.sh" || true; }

case "${1:-}" in
  --stop) stop_server; exit 0 ;;
  --uninstall)
    stop_server
    if [ "$OS" = mac ]; then rm -rf "$MAC_APP"; else rm -f "$LINUX_DESKTOP" "$LINUX_ICON"; fi
    # Remove the app's code but keep its data (backups shown in Health → History).
    (cd "$APP_HOME" 2>/dev/null && rm -rf server client scripts node_modules package.json package-lock.json data/launcher.env)
    echo "Removed the $NAME app. Your ~/.claude config and backups ($APP_HOME/data) were kept."
    exit 0 ;;
  "") ;;
  *) fail "Unknown option: $1" ;;
esac

# --- requirements ---
command -v node >/dev/null || fail "Node.js 18 or newer is required: https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || fail "Node.js 18 or newer is required (found $(node -v))."
command -v npm >/dev/null || fail "npm is required (it comes with Node.js)."
command -v claude >/dev/null || echo "! The claude CLI isn't on your PATH. The panel still opens, but AI features and plugin actions need Claude Code: https://claude.com/claude-code"

# --- build ---
echo "Installing dependencies…"
(cd "$DIR" && npm ci --no-audit --no-fund --loglevel=error >/dev/null)
(cd "$DIR/client" && npm ci --no-audit --no-fund --loglevel=error >/dev/null)
echo "Building…"
out="$(cd "$DIR" && npm run build 2>&1)" || { echo "$out" >&2; fail "Build failed."; }

# --- copy the built app to APP_HOME ---
stop_server >/dev/null   # it only picks up new code when restarted
mkdir -p "$APP_HOME/data"
# First install: bring along backups and state from a previous in-clone run.
if [ -d "$DIR/data" ] && [ ! -e "$APP_HOME/data/.migrated" ]; then
  cp -R "$DIR/data/." "$APP_HOME/data/" 2>/dev/null || true
  rm -f "$APP_HOME/data/server.pid" "$APP_HOME/data/launcher.env"
fi
touch "$APP_HOME/data/.migrated"
(cd "$APP_HOME" && rm -rf server client scripts node_modules package.json package-lock.json)
cp -R "$DIR/server" "$DIR/scripts" "$DIR/package.json" "$DIR/package-lock.json" "$APP_HOME/"
mkdir -p "$APP_HOME/client" && cp -R "$DIR/client/dist" "$APP_HOME/client/dist"
(cd "$APP_HOME" && npm ci --omit=dev --no-audit --no-fund --loglevel=error >/dev/null)
chmod +x "$APP_HOME/scripts/launch.sh" "$APP_HOME/scripts/stop.sh"

# The icon starts outside your shell, so remember where node and claude are.
{
  printf 'NODE=%q\n' "$(command -v node)"
  printf 'export PATH=%q\n' "$PATH"
} >"$APP_HOME/data/launcher.env"

# --- app icon ---
if [ "$OS" = mac ]; then
  rm -rf "$MAC_APP"
  mkdir -p "$MAC_APP/Contents/MacOS" "$MAC_APP/Contents/Resources"
  cat >"$MAC_APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>local.claude-control-panel</string>
  <key>CFBundleExecutable</key><string>launcher</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
</dict></plist>
PLIST
  printf '#!/bin/bash\nexec %q\n' "$APP_HOME/scripts/launch.sh" >"$MAC_APP/Contents/MacOS/launcher"
  chmod +x "$MAC_APP/Contents/MacOS/launcher"
  ICONSET="$(mktemp -d)/icon.iconset"
  mkdir -p "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$DIR/client/public/icon-512.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    d=$((s * 2)); [ $d -le 512 ] && sips -z $d $d "$DIR/client/public/icon-512.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$MAC_APP/Contents/Resources/icon.icns"
  rm -rf "$(dirname "$ICONSET")"
  touch "$MAC_APP"
  WHERE="Applications → $NAME (or Spotlight). Drag it to the Dock to keep it there."
else
  mkdir -p "$(dirname "$LINUX_DESKTOP")" "$(dirname "$LINUX_ICON")"
  cp "$DIR/client/public/icon.svg" "$LINUX_ICON"
  cat >"$LINUX_DESKTOP" <<DESKTOP
[Desktop Entry]
Type=Application
Name=$NAME
Comment=See and manage your Claude Code setup
Exec="$APP_HOME/scripts/launch.sh"
Icon=$LINUX_ICON
Terminal=false
Categories=Development;
Keywords=claude;skills;plugins;hooks;pipeline;
DESKTOP
  chmod +x "$LINUX_DESKTOP"
  command -v update-desktop-database >/dev/null && update-desktop-database "$(dirname "$LINUX_DESKTOP")" 2>/dev/null || true
  WHERE="your app menu → $NAME (pin it to the dock to keep it there)."
fi

echo "✔ Installed. Open it from $WHERE"
echo "  Stop the server: ./install.sh --stop   ·   Remove the app: ./install.sh --uninstall"
"$APP_HOME/scripts/launch.sh"
