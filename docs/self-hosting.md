# Self-hosting

Run the builder on your own server: you, the owner, build and publish as many sites as you like, with the AI you
already use (Claude Code, Codex, Cursor, ChatGPT, Claude) and your own email account. It's a single-owner install: one
account (yours), no plans, no credits and no billing. The files are in [`self-hosting/`](../self-hosting).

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
  photos, a Google sign-in client, a GitHub App and a Supabase OAuth app. Each feature stays off, and says so, until its key is set.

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

5. **Connect your AI** (see [Your own AI tools](#your-own-ai-tools)), or open a project's terminal and run Claude Code
   or Codex there. Add the other keys (email, photos) on the Keys page (your avatar menu > Keys). The builder's own
   AI chat is off; [turn it on](#the-built-in-ai-chat) if you want it.

The admin is at `https://admin.app.example.com`: sign in with your own email and password.

## Using it

- **Custom domains** connect from a project's Domain page as on the hosted product: the owner points a CNAME at
  `sites.<sites domain>` (or an A record at the server), and the certificate is issued on the first visit.
- **Settings.** Every setting's default is in `self-hosting/defaults.env`. Change one by adding it to `.env`, which
  wins, then `docker compose up -d`. Don't edit `defaults.env`: updates change it.
- **Disk.** Set `UPLOADS_LIMIT_GB` in `.env` to cap the files sites and visitors upload (all projects together).
  There are no other limits.

## Your own AI tools

The install has an MCP server at `<your dashboard>/mcp`, on by default. Connect Claude Code, Codex, Cursor or any
MCP client to it and they can read, edit, check, preview and publish your projects, with every change going through
the same build check as the builder's own AI. You sign in once in the browser and approve the connection.

```sh
# Claude Code
claude mcp add --transport http orngpages https://app.example.com/mcp
# Codex
codex mcp add orngpages --url https://app.example.com/mcp
codex mcp login orngpages
```

Use your own dashboard's address (`http://orngpages.localhost/mcp` when trying it on your computer). You can see and
disconnect them in Account, Connected apps. `MCP_SERVER_ENABLED=false` in `.env` turns the server off.

In the builder, **Your AI** shows what your AI did (each change with a picture and Undo) and takes your messages to
it: pick something on the page with Select and press **Ask AI** to point at it, attach screenshots, photos or text
files, and send. Your AI reads them the next time it works on your site; to start it now, paste the line the builder
shows after you send ("Check my OrngPages messages…") into your AI. Attached files are private to the message and
deleted 30 days after your AI read it (90 if it never did), unless you or your AI add a photo to the site's images.

## GitHub sync

A project's code can live in a GitHub repository, both ways: each change here is pushed there, and commits pushed from
someone's own computer come back into the project's draft. It needs a GitHub App of your own:

1. Make one at [github.com/settings/apps/new](https://github.com/settings/apps/new) (use your dashboard's address):

   | Setting | Value |
   |---|---|
   | Callback URL | `https://app.example.com/integrations/github/callback` |
   | Expire user authorization tokens, Request user authorization (OAuth) during installation | on |
   | Webhook URL | `https://app.example.com/api/v1/integrations/github/webhook`, with a secret of your own |
   | Repository permissions | Contents: read and write. Administration: read and write (to create repositories). Metadata: read |
   | Subscribe to events | **Push**, Repository |

2. Save its values on the Keys page, under GitHub sync.
3. Open a project's **Integrations**, then GitHub, and connect. When GitHub asks which repositories to allow, choose
   "Only select repositories": the app needs no others.

The Push event brings commits in at once. Without it (or when the dashboard isn't on the internet, so GitHub can't
reach the webhook) they come in when you open the project's GitHub page, press **Sync now**, or save the next change.
A commit goes through the same checks as a change made here, never publishes by itself, and can be undone.

## The built-in AI chat

The builder also has its own AI chat, which builds and changes sites on model calls billed to an AI key of yours.
It's off by default. To use it, add an AI key on the Keys page, then turn on **Builder AI chat** in the admin's
Features (`https://admin.app.example.com`). The admin refuses to turn it on without a key. Once on, the builder shows
two tabs, Your AI and AI chat.

## Your own backend on Supabase

A project can keep its app's data, sign-in, uploaded files and server functions in your own
[Supabase](https://supabase.com) account instead of the built-in database. Your connected AI, or the AI chat, builds it there: tables
with access rules, functions for payments or nightly jobs, sign-in by email or Google. You approve
your Supabase account once; the AI makes the Supabase project and works on its own from there. Each change is checked
first, and only one that deletes data you already have, or opens it to everyone, waits for your yes on the project's
Supabase page. It's off until you set it up:

1. On Supabase, open your organization's settings, then OAuth Apps, and publish an app. Its callback address is
   `https://app.example.com/connect/supabase/callback` (your own dashboard's). Give it these permissions:

   | Permission | Access |
   |---|---|
   | Organizations, Analytics | Read |
   | Projects, Database, Auth, Edge Functions, Secrets | Read and write |

   Connecting takes an Owner or Administrator of the Supabase organization: Supabase lets no other role approve
   Auth, Projects and Secrets write.

2. Save its client ID and secret on the Keys page, under Supabase.
3. Turn on **Supabase backend** in the admin's Features.
4. Open a project's **Integrations**, then Supabase, and press **Connect Supabase**, or ask your connected AI or the
   AI chat to.

Good to know:

- Visitors' browsers read and save the app's data on Supabase directly, not through this server.
- Sign-in emails go out from here, in the site's name, once email is set up on the Keys page and the dashboard has a
  public `https://` address. Without those, Supabase's own sender sends them: only 2 an hour, in Supabase's name.
  An email service you set up on Supabase yourself is left alone. If your dashboard isn't on the internet, publish only
  the path `/api/v1/integrations/supabase/emails/` at a public `https://` address and put that address in `.env` as
  `SUPABASE_EMAILS_URL`.
- Supabase pauses a free project after about a week without visitors. The Supabase page wakes it up again, and you get
  an email when a published site's project was paused.
- Disconnecting never touches the Supabase project or its data.
- `SUPABASE_BACKEND_ENABLED=false` in `.env` stops all calls to Supabase. Published sites keep working.

## The Chatbot

Under a project's **Integrations**, the Chatbot puts a [Kybot](https://kybot.dev) chat popup on the site, answering visitors from the site's
own pages. It connects to the live Kybot at [kybot.dev](https://kybot.dev): press **Connect with Kybot**, sign in or
sign up there, and approve. The bot is yours on Kybot, with its own plans and credits; this server only keeps
the key you approved, sends the published pages to the bot's memory, copies its leads into the project's Leads and
adds the popup to the site (its address is added to the bot's allowed websites by itself).

The way back from Kybot must be `https://`, or `http://` on this computer (`localhost` or `*.localhost`), so a trial
on another machine over plain `http://` can't connect. `CHATBOT_URL=` (empty) in `.env` turns the Chatbot off.
Kybot used to live at `bot.orngpages.com`, set as `ORNGBOT_URL`: an install with that line still runs, but connecting
asks you to set `CHATBOT_URL=https://kybot.dev` instead.

## The terminal

The builder can open a terminal in each project's folder, so you build with the AI you already pay for: run
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) or [Codex](https://github.com/openai/codex) there and
what they change is saved to your site. It's on by default on a single-owner install; `TERMINAL_ENABLED=false` in
`.env` turns it off.

- **The folder.** Opening the terminal writes the project to `TERMINAL_PROJECTS_DIR/<its address>` (for example `petal-field`). Every change
  made there is saved a moment later through the same check as the builder's own AI (it must build and render), as
  one change you can undo, shown as "Terminal" in the history. A change that doesn't build stays in the folder,
  unsaved, with the reasons in `.orngpages/last-save.md` and above the terminal. Files you locked in the Code view
  are put back if changed there. When the builder and the terminal change the same file, the builder's version wins
  and the folder's copy is kept in `.orngpages/conflicts/`.
- **The rules.** The folder gets an `AGENTS.md` (Codex and most tools read it) and a `CLAUDE.md` (Claude Code) with
  what site code may do, written fresh each time the terminal opens. Neither is part of the site.
- **Who can reach it.** Only you, signed in: the terminal (ttyd) listens on `127.0.0.1` only, on a random port with
  its own password, and the app checks your sign-in on every request to it. Signing out closes it within a minute.
  It keeps working in the background: switching views, closing the tab or reloading doesn't stop what runs in it,
  and opening it again picks up the same session (it runs in tmux; installed in the Docker image, `brew install tmux`
  natively). **Stop** ends it. A terminal with no traffic for `TERMINAL_IDLE_MINUTES` (30) and nothing but a shell
  running in it stops; its folder stays.
- **Starting a project there.** On an install with the terminal, **New project** (and the page after you sign up)
  offers **Build in the terminal**: name the project and it opens in the terminal, its folder named after it. A new
  project's address follows its first real name until it's published.
- **This install's tools, already connected.** In Docker, Claude Code and Codex in the terminal are connected to this
  install's MCP server with no sign-in (a "Terminal" connection in Connected apps), so they can take screenshots, run
  the checks, test an app, read its records and publish when you ask. Remove the connection there to end it; the next
  terminal start makes a new one.
- **It's a shell** with your app's access, so anything you run there can reach what the app can (its database
  included). Run tools you trust. It's on by default; turn it off with `TERMINAL_ENABLED=false` if you don't use it.

### On your own computer (recommended)

Run the app natively, next to your terminal tools, and the terminal shares the sign-in you already have (on a Mac,
Claude Code keeps it in the Keychain, which Docker can't see; Codex keeps a file in your home folder).

1. Install ttyd and tmux: `brew install ttyd tmux` (macOS) or `sudo apt install ttyd tmux` (Ubuntu, Debian 13).
   Elsewhere, take ttyd from [its releases](https://github.com/tsl0922/ttyd/releases).
2. In `backend/.env.dev` (or `.env.prod`), set `SINGLE_OWNER=true` (the terminal is on with it). Optional:
   `TERMINAL_PROJECTS_DIR` (default `~/orngpages-projects`), `TERMINAL_SHELL` (default your `$SHELL`).
3. Start the app (`pnpm dev`), open a project and pick **Terminal** next to Preview and Code. Run `claude` or
   `codex`: you're already signed in.

### With Docker

The shells run in their own `terminal` container (tmux, git, Node for npm), as the app's user, with HOME on the
`terminal-data` volume, so you sign in to Claude Code or Codex once and it lasts across updates. The `api` container
runs ttyd and attaches to them through the same volume. The terminal container's image holds nothing of the app's
build, so `docker compose up -d --build` after an update leaves it running: Claude Code keeps working through the
update, and the api picks its terminals up again when it starts. It may use up to 4 GB (`mem_limit` in
`docker-compose.yml`).

1. The terminal is on. `docker compose up -d`, open a project and pick **Terminal**.
2. Install your tool into the volume (once): `npm install -g @anthropic-ai/claude-code` or
   `npm install -g @openai/codex`.
3. Sign in once, inside the terminal:
   - **Claude Code:** run `claude` and choose to sign in. It prints a link: open it in your browser, approve, and
     paste the code it shows back into the terminal.
   - **Codex:** run `codex login --device-auth`, open the link it prints and enter the code (or sign in with an API
     key: `codex login --with-api-key`).

## Updating

```sh
cd orngpages && git pull
cd self-hosting && docker compose up -d --build
```

Migrations run on start and only go forward, so take a backup first.

**Updating past 2026-12-17:** the builder's own AI chat is now off by default, and the builder opens on Your AI. If
you used the chat, turn it back on in the admin's Features ([The built-in AI chat](#the-built-in-ai-chat)); your
earlier chats are kept and readable either way.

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
