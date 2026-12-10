<div align="center">

<img src=".github/assets/logo.svg" width="72" alt="" />

# OrngPages

**Build a website or web app by chatting with AI.**<br />
Open source, self-hosted, made for small businesses.

[![CI](https://github.com/mtalha7274/orngpages/actions/workflows/ci.yml/badge.svg)](https://github.com/mtalha7274/orngpages/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**[Try it live at orngpages.com](https://orngpages.com)** · [Run it yourself](#run-it-yourself) ·
[Contributing](CONTRIBUTING.md)

<img src=".github/assets/site-desktop.jpg" alt="The builder: the chat on the left, the site it built on the right" />
<p><sub><b>Build by chatting.</b> The chat on the left, your site on the right.</sub></p>
<br />

<img src=".github/assets/code-desktop.jpg" alt="The code view: the project's files and code" />
<p><sub><b>The code is yours.</b> Real React files you can read, download or sync to GitHub.</sub></p>
<br />

<img src=".github/assets/db-desktop.jpg" alt="The database view: an app's records" />
<p><sub><b>Apps, not just pages.</b> A database, visitor accounts and file uploads built in.</sub></p>

</div>

## On your phone too

<table>
  <tr>
    <td align="center" width="33%"><img src=".github/assets/site-mobile.jpg" alt="The preview on a phone" /><br /><sub>Preview</sub></td>
    <td align="center" width="33%"><img src=".github/assets/code-mobile.jpg" alt="The files on a phone" /><br /><sub>Code</sub></td>
    <td align="center" width="33%"><img src=".github/assets/db-mobile.jpg" alt="The database on a phone" /><br /><sub>Database</sub></td>
  </tr>
</table>

## Features

- **Build by chatting.** Describe the business; the AI builds it, then changes it when you ask.
- **Apps, not just pages.** Database, visitor accounts, file uploads and AI, with no servers to write.
- **Edit on the page.** Click any text in the preview to change it.
- **Your own AI tools.** Connect Claude Code, Cursor or ChatGPT through the built-in MCP server.
- **Your code.** See it, download it, or sync it to GitHub.
- **Leads, analytics and SEO** for every site.
- **Custom domains**, with certificates handled for you.

## Run it yourself

You need [Git](https://git-scm.com/downloads) and Docker. On your computer it runs at `https://orngpages.localhost`
and needs ports 80 and 443 free; on a server, at your own domains.

<details>
<summary><b>macOS</b></summary>

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
2. In Terminal:

   ```sh
   git clone https://github.com/mtalha7274/orngpages.git
   cd orngpages/self-hosting
   APP_DOMAIN=orngpages.localhost SITES_DOMAIN=orngpages.localhost ./setup.sh --yes
   docker compose up -d --build
   ```

3. Trust the local certificate, so the browser stops warning:

   ```sh
   docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .
   sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain root.crt
   ```

</details>

<details>
<summary><b>Windows</b></summary>

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it. It sets up WSL 2.
2. In PowerShell, install Ubuntu once with `wsl --install -d Ubuntu`, then open **Ubuntu** from the Start menu.
3. In the Ubuntu window (keep the code in your Linux home folder, not under `/mnt/c`):

   ```sh
   git clone https://github.com/mtalha7274/orngpages.git
   cd orngpages/self-hosting
   APP_DOMAIN=orngpages.localhost SITES_DOMAIN=orngpages.localhost ./setup.sh --yes
   docker compose up -d --build
   ```

4. Trust the local certificate, so the browser stops warning:

   ```sh
   docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .
   explorer.exe .
   ```

   Double-click `root.crt`, then **Install Certificate** → **Local Machine** → **Place all certificates in the
   following store** → **Trusted Root Certification Authorities**.

</details>

<details>
<summary><b>Linux</b></summary>

1. Install [Docker Engine](https://docs.docker.com/engine/install/) and its Compose plugin (or Docker Desktop).
2. In a terminal:

   ```sh
   git clone https://github.com/mtalha7274/orngpages.git
   cd orngpages/self-hosting
   APP_DOMAIN=orngpages.localhost SITES_DOMAIN=orngpages.localhost ./setup.sh --yes
   docker compose up -d --build
   ```

3. Trust the local certificate, so the browser stops warning (Debian and Ubuntu; Firefox and Chrome may also need it
   imported in their own certificate settings):

   ```sh
   docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .
   sudo cp root.crt /usr/local/share/ca-certificates/orngpages.crt && sudo update-ca-certificates
   ```

</details>

<details>
<summary><b>Linux server</b> (your own domains)</summary>

1. Install [Docker Engine](https://docs.docker.com/engine/install/) and its Compose plugin, and point your domains at
   the server.
2. On the server:

   ```sh
   git clone https://github.com/mtalha7274/orngpages.git
   cd orngpages/self-hosting
   ./setup.sh                  # asks for your domains, writes the settings
   docker compose up -d --build
   ```

The full guide, DNS included: [docs/self-hosting.md](docs/self-hosting.md).

</details>

Then open your dashboard and add your AI key on the Keys page. On your computer, two things need a real server:
custom domains, and the AI's own screenshots of the page it built.

## Contributing

Local setup and the checks a pull request runs: [CONTRIBUTING.md](CONTRIBUTING.md). How the AI works, in plain
words: [docs/how-the-ai-works.md](docs/how-the-ai-works.md).

```
backend/                  NestJS: the API, the sites host and the worker
frontend/                 the owner's dashboard (React, Vite, Tailwind CSS)
admin/                    the install's admin
packages/shared/          schemas and types every app shares
packages/site-components/ the site kit generated sites are built with
self-hosting/             the Docker Compose stack
```

## License

[Apache 2.0](LICENSE). The name and logo are trademarks: see [TRADEMARKS.md](TRADEMARKS.md). Found a security
problem? Report it privately: [SECURITY.md](SECURITY.md).
