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

<img src=".github/assets/site-desktop.jpg" alt="The builder: what your AI changed on the left, the site on the right" />
<p><sub><b>Build with your own AI.</b> Claude Code, Codex or ChatGPT; every change shows up with a picture and Undo.</sub></p>
<br />

<img src=".github/assets/code-desktop.jpg" alt="The code view: the project's files and code" />
<p><sub><b>The code is yours.</b> Real React files you can read, download or sync to GitHub.</sub></p>
<br />

<img src=".github/assets/terminal-desktop.jpg" alt="The terminal: Claude Code working on the project's files" />
<p><sub><b>A terminal in the builder.</b> Run Claude Code or Codex on the project's files; every save is checked first.</sub></p>
<br />

<img src=".github/assets/capabilities-desktop.jpg" alt="Capabilities: leads, analytics, SEO, a chatbot, a database and visitor accounts" />
<p><sub><b>Apps, not just pages.</b> Leads, analytics, a chatbot, a database and visitor accounts, one click each.</sub></p>

</div>

## Features

- **Build with your own AI.** Claude Code, Codex, Cursor or ChatGPT build and change the site over the built-in MCP
  server or in the built-in terminal; tell it what to change from the builder, pointing at anything on the page.
- **Or the built-in chat** (off by default; it needs an AI key): describe the business, and it builds it.
- **Apps, not just pages.** Database, visitor accounts, file uploads and AI, with no servers to write.
- **Edit on the page.** Click any text in the preview to change it.
- **Your code.** See it, download it, or sync it to GitHub.
- **Leads, analytics and SEO** for every site.
- **Custom domains**, with certificates handled for you.

## Run it yourself

You need [Git](https://git-scm.com/downloads) and Docker. On your computer it runs at `http://orngpages.localhost`
and needs port 80 free, with no certificate to set up; on a server, at your own domains over HTTPS.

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

3. Open `http://orngpages.localhost`.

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

4. Open `http://orngpages.localhost` in your Windows browser.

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

3. Open `http://orngpages.localhost`.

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

Then open your dashboard and connect your AI (Claude Code, Codex, Cursor, ChatGPT) to its MCP server, or open a
project's terminal. The built-in AI chat is off until you add an AI key and turn it on in the admin. On your computer,
two things need a real server: custom domains, and the AI's own screenshots of the page it built.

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
