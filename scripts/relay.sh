#!/bin/zsh
# Set up the public side on a server you own: nginx + a Let's Encrypt certificate for
# DOMAIN, forwarding to the port the Mac's reverse tunnel opens there. Expects root
# over SSH and a Debian-style nginx (sites-available) with certbot installed.
#   scripts/relay.sh DOMAIN SSH_HOST [REMOTE_PORT]
# Set P2S_EMAIL to give Let's Encrypt an address for expiry notices.
# Whatever goes wrong, nginx on the server is left with a config it can load.
set -e
cd "$(dirname "$0")/.."
DOMAIN=${1:?usage: relay.sh DOMAIN SSH_HOST [REMOTE_PORT]}
RELAY=${2:?usage: relay.sh DOMAIN SSH_HOST [REMOTE_PORT]}
RPORT=${3:-18765}
# Both go into a config file and a remote command line.
[[ $DOMAIN =~ '^[A-Za-z0-9.-]+$' && $RPORT =~ '^[0-9]{1,5}$' && $RPORT -gt 0 && $RPORT -le 65535 && $RELAY != -* ]] || { echo "not a domain name and a port: $DOMAIN $RPORT" >&2; exit 1; }
remote() { ssh -o BatchMode=yes $RELAY "$@"; }
conf() { sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$RPORT/g" deploy/nginx.conf | { [[ $1 == tls ]] && sed 's/^#TLS \{0,1\}//' || cat; } }

# Install the config and keep it only if nginx accepts it. One it rejects is swapped
# back for the one before (or removed, if there was none) before anything is reloaded.
put() {
  conf $1 | remote '
    cd /etc/nginx || exit 1
    new=sites-available/phone2skydive.conf
    rm -f $new.before
    [ -f $new ] && cp $new $new.before
    cat > $new && ln -sf ../$new sites-enabled/phone2skydive.conf
    if out=$(nginx -t 2>&1); then rm -f $new.before; systemctl reload nginx; exit; fi
    echo "nginx rejected the new config; put the previous one back:" >&2
    echo "$out" | tail -3 >&2
    if [ -f $new.before ]; then mv $new.before $new; else rm -f $new sites-enabled/phone2skydive.conf; fi
    exit 1'
}
# The certificate on the server names this domain. One left by a run for another
# domain does not, and has to be issued again.
covered() {
  remote "openssl x509 -in /etc/letsencrypt/live/phone2skydive/fullchain.pem -noout -text 2>/dev/null | grep -oE 'DNS:[^, ]+' | grep -qxF 'DNS:$DOMAIN'"
}

remote 'mkdir -p /var/www/p2s-acme'
if ! covered; then
  put http  # nginx cannot load the HTTPS half before the certificate exists
  # A server that has never used certbot has no Let's Encrypt account yet.
  account=''
  if ! remote 'ls /etc/letsencrypt/accounts/*/directory/*/regr.json >/dev/null 2>&1'; then
    account=${P2S_EMAIL:+-m $P2S_EMAIL}
    account=${account:---register-unsafely-without-email}
  fi
  remote "certbot certonly --webroot -w /var/www/p2s-acme -d $DOMAIN --cert-name phone2skydive -n --agree-tos $account --renew-with-new-domains --deploy-hook 'systemctl reload nginx'" \
    && covered || {
      echo "no certificate for $DOMAIN. The server answers on port 80 only; HTTPS is not set up." >&2
      echo "check that $DOMAIN resolves to the server and that port 80 is reachable, then run this again." >&2
      exit 1
    }
fi
put tls
echo "relay ready: https://$DOMAIN -> $RELAY:127.0.0.1:$RPORT"
