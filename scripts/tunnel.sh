#!/bin/zsh
# Hold the reverse tunnel open: the relay's 127.0.0.1:REMOTE_PORT leads to the host on
# this Mac. ssh exits when the link dies; launchd starts this script again.
#   scripts/tunnel.sh SSH_HOST [REMOTE_PORT]
RELAY=${1:?usage: tunnel.sh SSH_HOST [REMOTE_PORT]}
RPORT=${2:-18765}
PORT=${P2S_PORT:-8765}
opts=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
# A tunnel that died without closing can hold the port for a minute or two; free it.
ssh $opts $RELAY "pid=\$(ss -ltnpH 'sport = :$RPORT' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1); [ -n \"\$pid\" ] && kill \$pid; true"
exec ssh $opts -N -T -o ExitOnForwardFailure=yes -R 127.0.0.1:$RPORT:127.0.0.1:$PORT $RELAY
