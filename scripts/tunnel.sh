#!/bin/zsh
# Hold the reverse tunnel open: the relay's 127.0.0.1:REMOTE_PORT leads to the host on
# this Mac. ssh exits when the link dies; launchd starts this script again.
#   scripts/tunnel.sh SSH_HOST [REMOTE_PORT]
RELAY=${1:?usage: tunnel.sh SSH_HOST [REMOTE_PORT]}
RPORT=${2:-18765}
PORT=${P2S_PORT:-8765}
opts=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
# Never terminate another listener. launchd retries after a stale tunnel expires.
[[ $RPORT =~ '^[0-9]{1,5}$' && $RPORT -gt 0 && $RPORT -le 65535 && $RELAY != -* ]] || exit 1
exec ssh $opts -N -T -o ExitOnForwardFailure=yes -R 127.0.0.1:$RPORT:127.0.0.1:$PORT $RELAY
