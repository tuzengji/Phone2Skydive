#!/bin/zsh
# Build the Mac helper if it is missing or stale, then start the host.
#   ./run.sh                          only this Mac can open the page
#   ./run.sh --lan --pair             phones on the same Wi-Fi; shows the pairing QR code
#   ./run.sh --public-url https://…   phones anywhere, through your relay (see scripts/relay.sh)
#   ./run.sh --awake                  also keep the Mac from sleeping while it runs
#   ./run.sh --build                  build the helper and stop
set -e
cd "$(dirname "$0")"
if [[ ! -x bin/skyctl || mac/skyctl/main.swift -nt bin/skyctl ]]; then
  mkdir -p bin
  swiftc -O -swift-version 5 mac/skyctl/main.swift -o bin/skyctl
fi
[[ $1 == --build ]] && exit 0
exec bun host/server.ts "$@"
