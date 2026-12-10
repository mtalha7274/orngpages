# Self-hosting

Run the builder on your own server: you, the owner, build and publish as many sites as you like, with your own AI
key and your own email account. It's a single-owner install: one account (yours), no plans, no credits and no
billing. The files are in [`self-hosting/`](../self-hosting).

## What you need

- A Linux server with Docker (Compose v2), at least 4 GB of memory and 20 GB of disk, with ports 80 and 443 open.
- A domain for the dashboard, for example `app.example.com`. An IP address won't do: certificates are issued for
  names. No domain yet? [Try it on your computer](#trying-it-on-your-computer) first.
- Somewhere for the sites to live: under the dashboard's domain (`<site>.app.example.com`, the default) or a second
  domain (`<site>.example-sites.com`). A second domain is safer: sites then aren't "same-site" with the dashboard,
  so code running on a site can never ride your dashboard session.
- DNS for the sites domain at a host Caddy can talk to, for the wildcard certificate (Cloudflare works out of the
  box; [another DNS host](#another-dns-host) needs one line changed).
- Optional, any time later, on the dashboard's Keys page: an [OpenRouter](https://openrouter.ai/settings/keys) key
  for the AI, a [Resend](https://resend.com) key for email, a [Pexels](https://www.pexels.com/api/) key for stock
  photos, a Google sign-in client and a GitHub App. Each feature stays off, and says so, until its key is set.

## Install

1. **DNS.** Point these at your server's IP address:

   | Record | Name | Why |
   |---|---|---|
   | A (and AAAA for IPv6) | `app.example.com` | the dashboard |
   | A | `admin.app.example.com` | the admin (AI settings, logs) |
   | A | `*.<sites domain>` | every site, the builder's previews and `assets.<sites domain>` (photos) |

   With the default (sites under the dashboard's domain), the last one is `*.app.example.com` and covers the
   admin too.

2. **Get the code and write your settings.**

   ```sh
   git clone https://github.com/mtalha7274/orngpages.git
   cd orngpages/self-hosting
   ./setup.sh
   ```

   It asks for the two domains, the server's IP address and a Cloudflare API token (Zone > DNS > Edit, for the sites
   domain's zone), then writes `.env` (addresses, passwords and secrets, all generated) and `master.env` (the key
   that encrypts what you save on the Keys page). **Back both up somewhere safe**, apart from your server. It ends by
   printing your setup code.

3. **Start it.**

   ```sh
   docker compose up -d --build
   ```

   The first build takes 10 to 20 minutes. Every start runs the database migrations first; `docker compose ps`
   shows `migrate` as exited (0) when they're done.

4. **Create your account** at `https://app.example.com` with the setup code (it's also `SETUP_CODE` in `.env`). The
   first account is the owner and sign-up closes after it; the code keeps anyone who finds the address first from
   claiming it. Use email and a password for this one: Google sign-in works once your account exists.

5. **Add keys** on the Keys page (your avatar menu > Keys). Without an AI key the chat is off; everything else
   (editing code, publishing, domains, forms) works without one.

The admin is at `https://admin.app.example.com`: sign in with your own email and password.

## Using it

- **Custom domains** connect from a project's Domain page as on the hosted product: the owner points a CNAME at
  `sites.<sites domain>` (or an A record at the server), and the certificate is issued on the first visit.
- **Settings.** Every setting's default is in `self-hosting/defaults.env`. Change one by adding it to `.env`, which
  wins, then `docker compose up -d`. Don't edit `defaults.env`: updates change it.
- **Disk.** Set `UPLOADS_LIMIT_GB` in `.env` to cap the files sites and visitors upload (all projects together).
  There are no other limits.

## Updating

```sh
cd orngpages && git pull
cd self-hosting && docker compose up -d --build
```

Migrations run on start and only go forward, so take a backup first.

Installed before 2026-12-10? The stack was called `orngpages-selfhosted` then; it's `orngpages` now. Keep your data
by adding this line to `self-hosting/.env` before updating:

```sh
COMPOSE_PROJECT_NAME=orngpages-selfhosted
```

## Backups

Keep `.env`, `master.env` and these two, off the server:

```sh
# The database
docker compose exec -T postgres pg_dump -U orngpages orngpages | gzip > db-$(date +%F).sql.gz
# Photos, uploads and published sites
docker run --rm -v orngpages_s3-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/files-$(date +%F).tgz -C /data .
```

The keys saved on the Keys page are in the database, encrypted with `master.env`'s key: a database backup is
useless without that key, and anyone with both can read them.

## Forgot your password

With email set up, use "Forgot password" on the sign-in page. Without it, reset it on the server:

```sh
docker compose run --rm -it api node dist/scripts/ops-owner-password.js
```

It asks for the new password and signs you out everywhere.

## Another DNS host

The wildcard certificate (`*.<sites domain>`) needs Caddy to create a DNS record. For a host other than Cloudflare:

1. Find its module at <https://caddyserver.com/docs/modules/> (`dns.providers.<name>`), for example
   `github.com/caddy-dns/route53`.
2. In `docker-compose.yml`, under `caddy` > `build`, add `CADDY_DNS_MODULE: github.com/caddy-dns/<name>` to `args`.
3. In `Caddyfile`, add a snippet like `(wildcard_tls_cloudflare)` with that module's settings, named
   `(wildcard_tls_<name>)`, and set `WILDCARD_TLS=<name>` in `.env` (plus the variables the snippet reads, passed to
   the `caddy` service).

## Trying it on your computer

With Docker Desktop, and nothing else on port 80. On Windows, run these in WSL (an Ubuntu window), with the code in
your Linux home folder. The [README](../README.md#run-it-yourself) has the steps for each system.

```sh
cd self-hosting
APP_DOMAIN=orngpages.localhost SITES_DOMAIN=orngpages.localhost ./setup.sh --yes
docker compose up -d --build
```

Then open `http://orngpages.localhost`. `*.localhost` names reach your computer without DNS, and with `*.localhost`
domains setup.sh picks plain HTTP: no certificates, nothing to trust and no browser warning. Your sites open at
`http://<site>.orngpages.localhost`. It writes three lines to `.env` for that: `APP_SCHEME=http` (Caddy serves port 80
only and every address the app makes starts with `http://`), `COOKIE_SECURE=false` (the sign-in cookie works over
HTTP) and `COMPOSE_FILE=docker-compose.yml:local-http.yml` (port 443 stays free). A server's install keeps HTTPS.
A trial set up with an older setup.sh runs on HTTPS with Caddy's own certificates (`WILDCARD_TLS=internal`); add those three
lines to its `.env` and run `docker compose up -d` to move it to HTTP.

Keep it on port 80: the app's addresses carry no port, so with `HTTP_PORT` set to another one, the links it makes
don't open. Two things need a real server: custom domains, and the AI's own screenshots of the page it built (the
worker's browser can't reach `*.localhost` names from inside its container, so that check fails).

## When something's wrong

- `docker compose ps` and `docker compose logs -f api worker caddy` show what's running and why not.
- Certificates: `docker compose logs caddy | grep -i error`. The wildcard needs the DNS token; the dashboard's needs
  ports 80 and 443 reachable from the internet.
- Start over on a server with no data you want: `docker compose down -v`, delete `.env` (keep `master.env` unless
  you also want to lose saved keys), run `./setup.sh` again.
