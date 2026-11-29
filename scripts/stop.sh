#!/usr/bin/env bash
# Stop the Claude Control Panel server started by the app icon.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$DIR/data/server.pid"
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  kill "$(cat "$PID_FILE")" && echo "Stopped Claude Control Panel."
else
  echo "Claude Control Panel is not running."
fi
rm -f "$PID_FILE"
