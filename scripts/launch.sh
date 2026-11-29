#!/usr/bin/env bash
# Start Claude Control Panel if it isn't running, then open it in the browser.
# Used by the app icon that install.sh creates; safe to run by hand.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
URL="http://localhost:4310"
DATA="$DIR/data"

# Apps opened from Finder / a desktop menu don't get your shell's PATH, so
# install.sh records where node and claude live.
[ -f "$DATA/launcher.env" ] && . "$DATA/launcher.env"

up() { curl -fs -o /dev/null --max-time 2 "$URL/api/session"; }

if ! up; then
  mkdir -p "$DATA"
  cd "$DIR"
  nohup "${NODE:-node}" server/index.js >>"$DATA/server.log" 2>&1 &
  echo $! >"$DATA/server.pid"
  for _ in $(seq 1 60); do up && break; sleep 0.25; done
fi

if ! up; then
  msg="Claude Control Panel did not start. See $DATA/server.log"
  echo "$msg" >&2
  if [ "$(uname -s)" = Darwin ]; then
    osascript -e "display alert \"Claude Control Panel\" message \"$msg\"" >/dev/null 2>&1 || true
  else
    command -v notify-send >/dev/null && notify-send "Claude Control Panel" "$msg" || true
  fi
  exit 1
fi

if [ "$(uname -s)" = Darwin ]; then open "$URL"; else xdg-open "$URL" >/dev/null 2>&1 & fi
