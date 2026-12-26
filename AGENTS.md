# AGENTS.md

Instructions for AI coding agents working in this repository. People: see [CONTRIBUTING.md](CONTRIBUTING.md).

An AI website builder for small businesses. Owners build their site by chatting with an AI agent; there's no
drag-and-drop editor. [docs/how-the-ai-works.md](docs/how-the-ai-works.md) and
[docs/agent-harness.md](docs/agent-harness.md) explain the agent.

## Layout

```
backend/                  NestJS: api, sites host, visitors' app API (apps) and worker; entries in src/main*.ts
frontend/                 React + Vite: the owner's dashboard (index.html) and the preview iframe (preview.html)
admin/                    React + Vite: the install's admin, on its own origin; its API is backend/src/admin
packages/shared/          zod schemas and types shared by every app
packages/site-components/ section components, the static renderer and the site kit (`@orngpages/site-kit`)
self-hosting/             the Docker Compose stack, its Caddyfile and setup.sh
```

Stack: pnpm workspaces + Turborepo, Node 24, TypeScript strict. Backend: NestJS, TypeORM + PostgreSQL, Redis +
BullMQ, S3-compatible storage. Frontend and admin: React, Vite, React Router, TanStack Query, Tailwind CSS v4
(shadcn/ui in `frontend/`). AI: the Vercel AI SDK on OpenRouter.

## Commands

```sh
docker compose --env-file .env.dev up -d --wait   # Postgres, Redis, S3 storage
pnpm dev                                          # everything, hot reload
pnpm build && pnpm lint && pnpm typecheck && pnpm test
pnpm db:migrate                                   # db:seed for demo data
```

- The backend's `build`, and every backend script that builds first (`db:*`, `ops:*`), runs `rm -rf dist`, which
  breaks a running `pnpm dev` (the api, sites and worker run from `dist`). Run them while it's stopped.
- Integration tests need Docker: `pnpm --filter @repo/backend exec vitest run --config vitest.integration.config.ts
  <file>`.
- Lint is Oxlint (no ESLint), format is Prettier. The Tailwind plugin reorders class names, so re-read a file after
  formatting it before editing it again.

## Rules

- **The product name lives only in `PRODUCT_NAME`** (`packages/shared/src/brand`). Never hard-code it in code.
- **The agent has no persona name.** Code calls it "agent" (`AgentTool`, `agent.system.*.md`); packages and data
  attributes say `orngpages` (`@orngpages/site-kit`, `data-orngpages-*`).
- **Sites are React code**, changed only through the file tools and the code API. Every edit must build and render
  (the build gate in `backend/src/code`) before it's saved. Site code may import only `react`,
  `@orngpages/site-kit`, `lucide-react` and its own files: no scripts, iframes, `fetch` or
  `dangerouslySetInnerHTML`. New projects use Tailwind v4, with the theme as shadcn tokens
  (`backend/src/code/build/tailwind.ts`).
- **Sites can be apps**, but their backend is only the platform's: `app/*.json` (schema, rules, settings) plus the
  kit's hooks. There the agent never writes servers, API routes, SQL or third-party backend clients;
  `packages/shared/src/app/agent-rules.ts` enforces that. Code that reads or writes `app_*` tables goes through
  `withAppScope`.
- **Or an app's backend is its owner's own Supabase** (`app/backend.json`, `@repo/shared/backend`,
  `backend/src/integrations/supabase`). There the same rules file lets pages use `@supabase/supabase-js` through the
  generated `src/lib/supabase.ts`, and functions live in `supabase/functions/`. Connected AIs and our own chat
  change that backend with the same tools (`backend/src/chat/tools/shared`), and only through the checks.
  Projects on the built-in backend behave exactly as before.
- **Every model call goes through `backend/src/ai`** (`model.factory.ts` for the agent, `llm.provider.ts` for the
  rest), never elsewhere.
- **Every AI setting has its default in the env files**: required, no code defaults. Add a new one to
  `backend/.env.example` and the env schema, and to `AI_SETTINGS` in `packages/shared/src/admin/ai-settings.ts` so
  the admin can override it.
- **Shared schemas are defined once** in `packages/shared` (zod). Import them; don't duplicate them.
- **The agent acts first.** On open-ended feedback it rebuilds in a clearly different direction, then offers one
  alternative. It asks only for facts only the owner knows (phone, hours, prices); until then the page leaves them
  out, never a placeholder.
- **New UI animates gracefully:** anything that opens, closes, expands or changes size eases into place (200 to
  300 ms), never a jump, and respects `prefers-reduced-motion` (`motion-reduce:transition-none` or `motion-safe:`).
- **Admin actions are audited.** Every admin write, and every admin read of owner data, goes through
  `AdminAuditService`. Impersonated sessions can't reach password or account deletion (`@NoImpersonation()`).
- **Secrets** live only in git-ignored `.env.dev` / `.env.prod` files: `backend/` for backend values, the root for
  shared ones, `frontend/` and `admin/` for public `VITE_*` values only (they ship to the browser). Update the
  matching `.env.example`; `pnpm check:env-examples` checks it. Never commit an env file.
- **Paid AI calls:** ask before running anything that calls a real model (the evals in `backend/test/evals`, live
  agent runs). Tests use scripted fake models.
- **Commits** are signed off (`git commit -s`, the DCO) and follow Conventional Commits.
