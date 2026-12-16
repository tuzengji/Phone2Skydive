#!/bin/zsh
# Keep Phone2Skydive running: start at login, restart on exit. Reached through ./p2s.
#   scripts/agent.sh install --lan                  phones on the same Wi-Fi connect directly
#   scripts/agent.sh install --public-url URL       phones connect through your relay
#   scripts/agent.sh tunnel SSH_HOST [REMOTE_PORT]  hold the reverse tunnel to the relay
#   scripts/agent.sh start | stop | restart | uninstall | status | logs
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST=com.phone2skydive.host
TUNNEL=com.phone2skydive.tunnel
AGENTS="$HOME/Library/LaunchAgents"
LOG="$HOME/Library/Logs/Phone2Skydive.log"
APP="$ROOT/bin/Phone2Skydive.app"
DOMAIN="gui/$(id -u)"

# agent LABEL PROGRAM ARGS...: write the job and (re)start it.
agent() {
  local label=$1 args=""
  shift
  for a in "$@"; do args+="<string>${a//&/&amp;}</string>"; done
  mkdir -p "$AGENTS"
  cat > "$AGENTS/$label.plist" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>$args</array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$(command -v bun)"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
XML
  launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
  # bootout returns before the old job is gone, and bootstrap fails while it lingers.
  for _ in {1..50}; do launchctl print "$DOMAIN/$label" >/dev/null 2>&1 || break; sleep 0.2; done
  launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
  echo "installed $label"
}

case "${1:-status}" in
install)
  shift
  # Rebuilding the app changes its signature and macOS forgets its permissions, so
  # build it only when it is missing or its source changed.
  if [[ ! -x "$APP/Contents/MacOS/Phone2Skydive" || "$ROOT/mac/launcher/main.swift" -nt "$APP/Contents/MacOS/Phone2Skydive" ]]; then
    mkdir -p "$APP/Contents/MacOS"
    swiftc -O -swift-version 5 "$ROOT/mac/launcher/main.swift" -o "$APP/Contents/MacOS/Phone2Skydive"
    cat > "$APP/Contents/Info.plist" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$HOST</string>
  <key>CFBundleName</key><string>Phone2Skydive</string>
  <key>CFBundleExecutable</key><string>Phone2Skydive</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>LSUIElement</key><true/>
</dict></plist>
XML
    codesign --force --sign - --identifier "$HOST" "$APP" 2>/dev/null
    echo "built $APP: allow it under Privacy & Security > Accessibility and > Screen & System Audio Recording"
  fi
  "$ROOT/run.sh" --build  # here rather than in the background, so the service is up when this returns
  if [[ " $* " == *" --lan "* && -f "$AGENTS/$TUNNEL.plist" ]]; then
    # Same Wi-Fi mode has no relay. A tunnel left over from relay mode would keep the
    # public address pointing at this Mac.
    launchctl bootout "$DOMAIN/$TUNNEL" 2>/dev/null || true
    rm -f "$AGENTS/$TUNNEL.plist"
    echo "removed $TUNNEL"
  fi
  agent $HOST "$APP/Contents/MacOS/Phone2Skydive" "$ROOT/run.sh" --awake "$@"
  for _ in {1..50}; do nc -z 127.0.0.1 ${P2S_PORT:-8765} 2>/dev/null && break; sleep 0.2; done
  nc -z 127.0.0.1 ${P2S_PORT:-8765} 2>/dev/null && echo "running. next: ./p2s pair" || echo "not answering yet: ./p2s logs"
  ;;
tunnel)
  agent $TUNNEL "$ROOT/scripts/tunnel.sh" "${2:?usage: $0 tunnel SSH_HOST [REMOTE_PORT]}" "${3:-18765}"
  ;;
uninstall)
  for label in $HOST $TUNNEL; do
    launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
    rm -f "$AGENTS/$label.plist"
  done
  echo "removed"
  ;;
status)
  for label in $HOST $TUNNEL; do
    echo "$label: $(launchctl print "$DOMAIN/$label" 2>/dev/null | awk '/^\tstate =/{s=$3} /^\tpid =/{p=$3} END{print (s ? s : "not installed") (p ? " pid " p : "")}')"
  done
  ;;
start)
  for label in $HOST $TUNNEL; do
    [[ -f "$AGENTS/$label.plist" ]] && launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist" 2>/dev/null || true  # already running is fine
  done
  "$0" status
  ;;
stop)
  # Until the next login or `start`; `uninstall` removes it for good.
  for label in $HOST $TUNNEL; do launchctl bootout "$DOMAIN/$label" 2>/dev/null || true; done
  echo "stopped"
  ;;
restart)
  for label in $HOST $TUNNEL; do launchctl kickstart -k "$DOMAIN/$label" 2>/dev/null || true; done
  "$0" status
  ;;
logs) tail -n 40 "$LOG" ;;
*) echo "usage: $0 install [host flags] | tunnel SSH_HOST [REMOTE_PORT] | start | stop | restart | uninstall | status | logs"; exit 1 ;;
esac
