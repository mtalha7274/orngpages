#!/usr/bin/env bash
# Writes this install's .env and master.env (OPEN-SOURCE-PLAN OS2.1). Run once, from this folder, before the first
# `docker compose up -d --build`. Guide: docs/self-hosting.md.
#
# It asks for your domains and generates every password and secret. Answers can also come from the environment, for
# scripted installs: APP_DOMAIN, SITES_DOMAIN, SERVER_IPV4, SERVER_IPV6, CADDY_CLOUDFLARE_TOKEN, and
# `--yes` to accept the defaults without asking.
set -euo pipefail

cd "$(dirname "$0")"
assume_yes=false
[ "${1:-}" = "--yes" ] && assume_yes=true

if [ -f .env ]; then
  echo ".env already exists. The database and file store were set up with the passwords in it, so it's kept."
  echo "To start over on a server with no data yet, delete .env (and run: docker compose down -v) first."
  exit 1
fi

ask() { # ask <variable> <question> [default]
  local name=$1 question=$2 default=${3:-} answer
  answer=${!name:-}
  if [ -z "$answer" ] && [ "$assume_yes" = false ]; then
    if [ -n "$default" ]; then
      read -r -p "$question [$default]: " answer
    else
      read -r -p "$question: " answer
    fi
  fi
  answer=${answer:-$default}
  printf -v "$name" '%s' "$answer"
}

secret() { # secret <bytes>: hex, safe in URLs
  openssl rand -hex "$1" 2>/dev/null || head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
}

domain_ok() { [[ $1 =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$ ]]; }

# A domain is needed: certificates are issued for names, not IP addresses. Without one, try it on this computer.
check_domain() { # check_domain <name>
  if [[ $1 =~ ^[0-9.]+$ || $1 == *:* ]]; then
    echo "\"$1\" is an IP address, but a server needs a domain name (certificates are issued for names)."
    echo "No domain yet? Try it on your own computer first: see \"Trying it on your computer\" in docs/self-hosting.md."
    exit 1
  fi
  domain_ok "$1" || { echo "\"$1\" isn't a domain name."; exit 1; }
}

echo "Your dashboard's address, for example app.example.com (point its DNS A record at this server)."
ask APP_DOMAIN "Dashboard domain"
APP_DOMAIN=$(printf '%s' "$APP_DOMAIN" | tr '[:upper:]' '[:lower:]')
check_domain "$APP_DOMAIN"

echo
echo "Sites live at <site>.<sites domain>. Press Enter to use the dashboard's domain (<site>.$APP_DOMAIN), or give a"
echo "second domain you own: safer, because sites then can't share the dashboard's cookies. Either way, add a"
echo "wildcard DNS record *.<sites domain> pointing at this server."
ask SITES_DOMAIN "Sites domain" "$APP_DOMAIN"
SITES_DOMAIN=$(printf '%s' "$SITES_DOMAIN" | tr '[:upper:]' '[:lower:]')
check_domain "$SITES_DOMAIN"

# A trial on this computer: *.localhost names need no DNS, and it runs on plain HTTP (no certificates to trust).
local_trial=false
if [[ $APP_DOMAIN == *.localhost && $SITES_DOMAIN == *.localhost ]]; then
  local_trial=true
fi

if [ "$local_trial" = true ]; then
  SERVER_IPV4=${SERVER_IPV4:-127.0.0.1}
  scheme_settings="# A trial on this computer: plain HTTP on port 80, no certificates. Every address starts with http://, and the
# sign-in cookie isn't marked Secure (browsers such as Safari drop Secure cookies on http:// addresses).
APP_SCHEME=http
COOKIE_SECURE=false
# Port 80 only: local-http.yml leaves 443 free.
COMPOSE_FILE=docker-compose.yml:local-http.yml"
else
  detected=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
  echo
  echo "This server's public IPv4 address (owners' custom domains point their A record at it)."
  ask SERVER_IPV4 "Server IPv4" "$detected"
  ask SERVER_IPV6 "Server IPv6 (Enter for none)" ""
  echo
  echo "The wildcard certificate for *.$SITES_DOMAIN is issued through your DNS host. With Cloudflare DNS, create an"
  echo "API token with Zone > DNS > Edit for that zone. Another DNS host: see \"Another DNS host\" in the guide."
  ask CADDY_CLOUDFLARE_TOKEN "Cloudflare API token"
  WILDCARD_TLS=cloudflare
  scheme_settings="# HTTPS: certificates from Let's Encrypt, the sites' wildcard one through your DNS host.
APP_SCHEME=https
WILDCARD_TLS=$WILDCARD_TLS
CADDY_CLOUDFLARE_TOKEN=$CADDY_CLOUDFLARE_TOKEN"
fi

setup_code=$(secret 6 | sed 's/\(....\)\(....\)\(....\)/\1-\2-\3/')

umask 077
cat > .env <<EOF
# This install's settings, written by setup.sh on $(date -u +%Y-%m-%d). Keep a copy somewhere safe: the passwords
# below unlock your database and file store. Any setting in defaults.env can be changed here too (this file wins).

# Addresses
APP_DOMAIN=$APP_DOMAIN
SITES_DOMAIN=$SITES_DOMAIN
SERVER_IPV4=$SERVER_IPV4
SERVER_IPV6=${SERVER_IPV6:-}

$scheme_settings

# The code the owner's sign-up asks for, so nobody else can claim this install before you do. Useless once your
# account exists.
SETUP_CODE=$setup_code

# Logins and secrets (generated)
POSTGRES_PASSWORD=$(secret 24)
APP_DB_PASSWORD=$(secret 24)
S3_SECRET_KEY=$(secret 24)
TLS_ASK_SECRET=$(secret 24)
JWT_ACCESS_SECRET=$(secret 32)
ADMIN_JWT_SECRET=$(secret 32)
STORE_LINK_SECRET=$(secret 32)
EOF

if [ ! -f master.env ]; then
  master=$(openssl rand -base64 32 2>/dev/null || head -c 32 /dev/urandom | base64)
  cat > master.env <<EOF
# The key that encrypts what you save on the Keys page and owners' site secrets, written by setup.sh. Back it up
# apart from the database backups: without it those values can't be read, and with it plus a backup, anyone can.
SITE_SECRETS_KEYS=v1:$master
EOF
fi

echo
echo "Wrote .env and master.env. Next:"
if [ "$local_trial" = true ]; then
  echo "  docker compose up -d --build"
  echo "  then open http://$APP_DOMAIN and create your account with the setup code: $setup_code"
else
  echo "  1. DNS: A record $APP_DOMAIN and admin.$APP_DOMAIN -> $SERVER_IPV4; *.$SITES_DOMAIN -> $SERVER_IPV4"
  echo "  2. docker compose up -d --build   (the first build takes a while)"
  echo "  3. Open https://$APP_DOMAIN and create your account with this setup code: $setup_code"
fi
