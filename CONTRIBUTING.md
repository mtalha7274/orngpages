# Contributing

Thanks for helping. Bug reports, fixes, docs and features are all welcome. For anything larger than a fix, open an
issue first so we can agree on the approach before you spend time on it.

## Sign your commits (DCO)

We don't ask for a contributor agreement. Instead every commit carries a `Signed-off-by:` line, which certifies the
[Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change, or otherwise have the
right to submit it under this project's license (Apache 2.0). Git adds the line for you:

```sh
git commit -s -m "fix(chat): keep the draft when the connection drops"
```

The name and email must be real ones you use (GitHub's private `noreply` address is fine). Forgot it? Sign the commits
on your branch and push again: `git rebase --signoff main && git push --force-with-lease`. A pull request whose commits
aren't all signed can't be merged.

## Set up

You need Node 24, pnpm 11 and Docker (for Postgres, Redis and S3-compatible storage).

```sh
cp .env.example .env.dev
cp backend/.env.example backend/.env.dev
cp frontend/.env.example frontend/.env.dev
docker compose --env-file .env.dev up -d --wait
pnpm install          # also installs the git hooks
pnpm setup:browser    # Chromium, for screenshots and browser tests
pnpm dev              # dashboard, admin, api, worker and sites; migrations run on start
```

The AI needs a key: set `AI_API_KEY` in `backend/.env.dev` (an [OpenRouter](https://openrouter.ai) key). Every other
service (email, photos, Google sign-in, GitHub) is optional; a feature without its key says so. Set
`SINGLE_OWNER=true` to work on the self-hosted flow: the first sign-up becomes the owner, and keys can be added on the
Keys page instead.

To run the stack as a server would, see [docs/self-hosting.md](docs/self-hosting.md).

## Before you open a pull request

```sh
pnpm lint && pnpm typecheck && pnpm test
```

- Keep a pull request to one change, with tests for what it fixes or adds.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat`, `fix`, `docs`,
  `refactor`, `test`, `chore`), with a scope where it helps: `fix(sites): …`. The hook warns; it doesn't block.
- Formatting is Prettier and linting is Oxlint; the pre-commit hook runs both on what you staged.
- Don't commit secrets or `.env.*` files. The hook scans for secrets with gitleaks; a made-up key in a test gets
  `// gitleaks:allow` on its line.
- A change to the agent's prompts, tools or models should say how you checked it; the AI evals call a real model and
  cost money, so they're run by maintainers.

## How the code fits together

- `backend/`: NestJS. The api, the sites host, the visitors' app API and the worker, each its own process.
- `frontend/`: the owner's dashboard (React, Vite, Tailwind CSS v4, shadcn/ui).
- `admin/`: the install's admin.
- `packages/shared/`: zod schemas and types every app shares. Define a schema once there and import it.
- `packages/site-components/`: the site kit (`@orngpages/site-kit`) that generated sites are built with.

[docs/how-the-ai-works.md](docs/how-the-ai-works.md) and [docs/agent-harness.md](docs/agent-harness.md) explain the
agent, its runs and its tools.

A few rules the code relies on:

- The product name lives only in `PRODUCT_NAME` (`packages/shared/src/brand`). Never hard-code it.
- Sites are React code, changed only through the code API, and every edit must build and render before it's saved.
  Site code may import only `react`, `@orngpages/site-kit`, `lucide-react` and its own files.
- Every model call goes through `backend/src/ai`.
- New UI eases into place (200 to 300 ms) and respects `prefers-reduced-motion`.

## Reporting a security problem

Not in an issue, please: see [SECURITY.md](SECURITY.md).

## Code of conduct

Be kind and assume good intent. Harassment, insults and personal attacks get comments removed and accounts blocked.
