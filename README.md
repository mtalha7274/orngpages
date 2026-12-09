<div align="center">

<img src=".github/assets/logo.svg" width="72" alt="" />

# OrngPages

**Build a website or web app by chatting with AI.**<br />
Open source, self-hosted, made for small businesses.

[![CI](https://github.com/mtalha7274/orngpages/actions/workflows/ci.yml/badge.svg)](https://github.com/mtalha7274/orngpages/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

<img src=".github/assets/site-desktop.jpg" alt="The builder: the chat on the left, the site it built on the right" />

</div>

## How it works

```mermaid
flowchart LR
  A["Describe your business"] --> B["AI writes the site<br/>as React code"]
  B --> C{"Builds and<br/>renders?"}
  C -- yes --> D["Saved: preview it"]
  C -- no --> B
  D --> E["Publish on<br/>your domain"]
```

Every change is checked before it's saved, so the site never breaks. Every change can be undone.

## Features

- **Build by chatting.** Describe the business; the AI builds it, then changes it when you ask.
- **Apps, not just pages.** Database, visitor accounts, file uploads and AI, with no servers to write.
- **Edit on the page.** Click any text in the preview to change it.
- **Your own AI tools.** Connect Claude Code, Cursor or ChatGPT through the built-in MCP server.
- **Your code.** See it, download it, or sync it to GitHub.
- **Leads, analytics and SEO** for every site.
- **Custom domains**, with certificates handled for you.

<table>
  <tr>
    <td width="50%"><img src=".github/assets/code-desktop.jpg" alt="The code view" /><p align="center">The code, always yours</p></td>
    <td width="50%"><img src=".github/assets/db-desktop.jpg" alt="The database view" /><p align="center">A database for every app</p></td>
  </tr>
</table>

### On your phone too

<p align="center">
  <img src=".github/assets/site-mobile.jpg" width="30%" alt="The preview on a phone" />
  &nbsp;
  <img src=".github/assets/code-mobile.jpg" width="30%" alt="The files on a phone" />
  &nbsp;
  <img src=".github/assets/db-mobile.jpg" width="30%" alt="The database on a phone" />
</p>

## Quick start

On a Linux server with Docker:

```sh
git clone https://github.com/mtalha7274/orngpages.git
cd orngpages/self-hosting
./setup.sh                  # asks for your domains, writes the settings
docker compose up -d --build
```

Then open your dashboard and add your AI key on the Keys page. The full guide, DNS included:
[docs/self-hosting.md](docs/self-hosting.md).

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
