# OrngPages

An AI website builder for small businesses: pool cleaners, salons, contractors. The owner builds their site by
chatting with an AI agent that works like the freelancer they'd otherwise hire. There's no drag-and-drop editor:
the agent writes the site as React code, and every change has to build and render before it's saved.

You can run it yourself, on your own server with your own AI key. A hosted version also exists.

## What it does

- **Build by chatting.** Describe the business; the agent builds the first version, then changes it on request.
  Big changes start with a plan the owner approves.
- **Edit on the page.** Click any text in the preview to change it yourself.
- **Apps, not just pages.** A site can have a database, visitor accounts, file uploads and AI inside it, all on the
  platform's own backend (no servers to write).
- **Leads.** Forms of any shape send their answers to the owner's inbox and the Leads list.
- **Analytics and SEO.** Visits for every site, and search and AI-search basics on every page.
- **Your own AI tools.** An MCP server lets Claude Code, Cursor, ChatGPT and others edit, check and publish a
  project.
- **Your code.** See the code, download the project, or sync it to GitHub.
- **Templates.** Start from a template you upload in the admin.
- **Custom domains** connect from a project's Domain page, with certificates handled for you.

## Run it

- **On a server:** [docs/self-hosting.md](docs/self-hosting.md). A Docker Compose stack, one setup script, and a
  single-owner install: one account (yours) with no plans or limits. Optional services (AI, email, photos, Google
  sign-in, GitHub) are set up on the dashboard's Keys page.
- **To work on the code:** [CONTRIBUTING.md](CONTRIBUTING.md) has the local setup and the checks a pull request
  runs.

## How it fits together

```
backend/                  NestJS: the api, the sites host, the visitors' app API and the worker
frontend/                 the owner's dashboard (React, Vite, Tailwind CSS, shadcn/ui)
admin/                    the install's admin (AI settings, templates, logs)
packages/shared/          zod schemas and types every app shares
packages/site-components/ the site kit (`@orngpages/site-kit`) generated sites are built with
self-hosting/             the Docker Compose stack and its setup script
```

How the agent works, in plain words: [docs/how-the-ai-works.md](docs/how-the-ai-works.md). Its chats, runs, tools and
streaming: [docs/agent-harness.md](docs/agent-harness.md).

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The product's name and logo are trademarks the license
doesn't cover: see [TRADEMARKS.md](TRADEMARKS.md) for what you may do with them.

Found a security problem? Please report it privately: [SECURITY.md](SECURITY.md).
