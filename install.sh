#!/usr/bin/env bash
# Install Claude Control Panel as a desktop app on macOS or Linux.
#   ./install.sh               install, or update after a git pull
#   ./install.sh --uninstall   remove the app (keeps your backups)
# On Windows use install.ps1.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="Claude Control Panel"
EXE="claude-control-panel"

fail() { echo "✖ $*" >&2; exit 1; }

case "$(uname -s)" in
  Darwin)
    OS=mac
    APP="$HOME/Applications/$NAME.app"
    USERDATA="$HOME/Library/Application Support/$NAME" ;;
  Linux)
    OS=linux
    APP="${XDG_DATA_HOME:-$HOME/.local/share}/$EXE/app"
    USERDATA="${XDG_CONFIG_HOME:-$HOME/.config}/$NAME"
    DESKTOP_FILE="${XDG_DATA_HOME:-$HOME/.local/share}/applications/$EXE.desktop"
    ICON_FILE="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps/$EXE.svg" ;;
  *) fail "Unsupported OS. On Windows run: powershell -ExecutionPolicy Bypass -File install.ps1" ;;
esac

case "${1:-}" in
  --uninstall)
    rm -rf "$APP"
    [ "$OS" = linux ] && rm -f "$DESKTOP_FILE" "$ICON_FILE"
    rm -f "$USERDATA/env.json"
    echo "Removed the $NAME app. Your ~/.claude config and backups ($USERDATA/data) were kept."
    exit 0 ;;
  "") ;;
  *) fail "Unknown option: $1" ;;
esac

# --- requirements ---
command -v node >/dev/null || fail "Node.js 18 or newer is required to build the app: https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || fail "Node.js 18 or newer is required (found $(node -v))."
command -v npm >/dev/null || fail "npm is required (it comes with Node.js)."
command -v claude >/dev/null || echo "! The claude CLI isn't on your PATH. The panel still opens, but AI features and plugin actions need Claude Code: https://claude.com/claude-code"

# --- build ---
echo "Installing dependencies…"
(cd "$DIR" && npm ci --no-audit --no-fund --loglevel=error >/dev/null)
(cd "$DIR/client" && npm ci --no-audit --no-fund --loglevel=error >/dev/null)
echo "Building…"
out="$(cd "$DIR" && npm run build 2>&1)" || { echo "$out" >&2; fail "Build failed."; }

# --- package as a desktop app (Electron) ---
echo "Packaging the app…"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ICON="$DIR/client/public/icon-512.png"
if [ "$OS" = mac ]; then
  mkdir -p "$TMP/icon.iconset"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$ICON" --out "$TMP/icon.iconset/icon_${s}x${s}.png" >/dev/null
    d=$((s * 2)); [ $d -le 512 ] && sips -z $d $d "$ICON" --out "$TMP/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$TMP/icon.iconset" -o "$TMP/icon.icns"
  ICON="$TMP/icon.icns"
fi
# Ship only what the app runs: server, desktop shell, built client, runtime deps.
out="$(cd "$DIR" && npx --no-install electron-packager . "$NAME" \
  --executable-name="$EXE" --app-bundle-id=local.claude-control-panel \
  --icon="$ICON" --out="$TMP/out" --overwrite --quiet \
  --ignore='^/(client/(?!dist)|test|scripts|data|install\.|README|\.claude|\.git)' 2>&1)" \
  || { echo "$out" >&2; fail "Packaging failed."; }
BUILT="$(find "$TMP/out" -mindepth 1 -maxdepth 1 -type d | head -1)"

# --- install ---
# The app starts outside your shell, so it gets the PATH recorded here to find
# `claude` and your hook commands.
mkdir -p "$USERDATA/data"
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ PATH: process.env.PATH }))' "$USERDATA/env.json"
# First install: bring along backups and state from earlier versions.
for old in "$DIR/data" "$HOME/Library/Application Support/$NAME/data" "${XDG_DATA_HOME:-$HOME/.local/share}/$EXE/data"; do
  if [ -d "$old" ] && [ "$old" != "$USERDATA/data" ] && [ ! -e "$USERDATA/data/.migrated" ]; then
    cp -R "$old/." "$USERDATA/data/" 2>/dev/null || true
  fi
done
rm -f "$USERDATA/data/server.pid" "$USERDATA/data/launcher.env"
touch "$USERDATA/data/.migrated"
# Leftovers of the previous script-based launcher.
(cd "$HOME/Library/Application Support/$NAME" 2>/dev/null && rm -rf server client scripts node_modules package.json package-lock.json) || true

if [ "$OS" = mac ]; then
  osascript -e "quit app \"$NAME\"" >/dev/null 2>&1 || true
  rm -rf "$APP"
  mkdir -p "$(dirname "$APP")"
  ditto "$BUILT/$NAME.app" "$APP"
  # Apple silicon only runs signed code; sign it for this machine.
  codesign --force --deep --sign - "$APP" >/dev/null 2>&1
  WHERE="Applications → $NAME (or Spotlight). Drag it to the Dock to keep it there."
  echo "✔ Installed. Open it from $WHERE"
  open "$APP"
else
  rm -rf "$APP"
  mkdir -p "$(dirname "$APP")" "$(dirname "$DESKTOP_FILE")" "$(dirname "$ICON_FILE")"
  cp -R "$BUILT" "$APP"
  cp "$DIR/client/public/icon.svg" "$ICON_FILE"
  cat >"$DESKTOP_FILE" <<DESKTOP
[Desktop Entry]
Type=Application
Name=$NAME
Comment=See and manage your Claude Code setup
Exec="$APP/$EXE"
Icon=$ICON_FILE
Terminal=false
Categories=Development;
StartupWMClass=$NAME
Keywords=claude;skills;plugins;hooks;pipeline;
DESKTOP
  chmod +x "$DESKTOP_FILE"
  command -v update-desktop-database >/dev/null && update-desktop-database "$(dirname "$DESKTOP_FILE")" 2>/dev/null || true
  echo "✔ Installed. Open it from your app menu → $NAME (pin it to the dock to keep it there)."
  (nohup "$APP/$EXE" >/dev/null 2>&1 &)
fi
echo "  Close the window to quit (that also stops its server). Remove it with: ./install.sh --uninstall"
