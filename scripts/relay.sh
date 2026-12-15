#!/bin/zsh
# Set up the public side on a server you own: nginx + a Let's Encrypt certificate for
# DOMAIN, forwarding to the port the Mac's reverse tunnel opens there. Expects root
# over SSH and a Debian-style nginx (sites-available) with certbot installed.
#   scripts/relay.sh DOMAIN SSH_HOST [REMOTE_PORT]
set -e
cd "$(dirname "$0")/.."
DOMAIN=${1:?usage: relay.sh DOMAIN SSH_HOST [REMOTE_PORT]}
RELAY=${2:?usage: relay.sh DOMAIN SSH_HOST [REMOTE_PORT]}
RPORT=${3:-18765}
conf() { sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$RPORT/g" deploy/nginx.conf | { [[ $1 == tls ]] && sed 's/^#TLS \{0,1\}//' || cat; } }
put() { conf $1 | ssh -o BatchMode=yes $RELAY 'cat > /etc/nginx/sites-available/phone2skydive.conf && ln -sf ../sites-available/phone2skydive.conf /etc/nginx/sites-enabled/phone2skydive.conf && nginx -t 2>&1 | tail -1 && systemctl reload nginx'; }

ssh -o BatchMode=yes $RELAY 'mkdir -p /var/www/p2s-acme'
if ! ssh -o BatchMode=yes $RELAY 'test -s /etc/letsencrypt/live/phone2skydive/fullchain.pem'; then
  put http  # the certificate does not exist yet, so nginx cannot load the HTTPS half
  ssh -o BatchMode=yes $RELAY "certbot certonly --webroot -w /var/www/p2s-acme -d $DOMAIN --cert-name phone2skydive -n --agree-tos --deploy-hook 'systemctl reload nginx' 2>&1 | tail -4"
fi
put tls
echo "relay ready: https://$DOMAIN -> $RELAY:127.0.0.1:$RPORT"
