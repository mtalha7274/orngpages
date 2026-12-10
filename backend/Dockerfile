# B15.1.1: one image, run as api/worker/sites depending on $SERVICE at container-run time. Built from the
# monorepo root (`docker build -f backend/Dockerfile .`) since pnpm workspace deps (@repo/shared,
# @repo/site-components) must be built first.
#
# Not built/tested against a real Docker daemon in this sandbox (no docker socket available here) — reviewed
# carefully against pnpm/turbo's documented behavior, but treat the first real build as the actual test.

# OPEN-SOURCE-PLAN OS5.3: ttyd for the builder's Terminal. Debian bookworm (node:24-slim) has no ttyd package, so it
# comes from ttyd's own release: a static binary for this platform, checked against the release's SHA-256.
ARG TARGETARCH
FROM scratch AS ttyd-amd64
ADD --checksum=sha256:8a217c968aba172e0dbf3f34447218dc015bc4d5e59bf51db2f2cd12b7be4f55 --chmod=755 \
    https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64 /ttyd
FROM scratch AS ttyd-arm64
ADD --checksum=sha256:b38acadd89d1d396a0f5649aa52c539edbad07f4bc7348b27b4f4b7219dd4165 --chmod=755 \
    https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.aarch64 /ttyd
FROM ttyd-${TARGETARCH} AS ttyd

FROM node:24-slim AS base
RUN corepack enable
WORKDIR /repo

# --- deps + build ---
FROM base AS build
# Dependencies first, from the lockfile alone, so Docker reuses this layer until the lockfile changes. Downloading
# all ~1,500 packages (and pnpm's supply-chain check on each) on every deploy took 8+ minutes under amd64 emulation
# and failed on one slow request. package.json only pins the pnpm version for corepack.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm turbo run build --filter=@repo/backend...
# The site runtime bundles (React + site kit) the build gate runs code sites on. Production can't bundle them
# itself (it ships `dist` only), so they're written into @repo/site-components/dist/kit before the deploy copy.
RUN node backend/dist/scripts/build-vendor-bundles.js
# Self-contained production install (backend + its resolved @repo/* workspace deps, prod dependencies only,
# no devDependencies, no other workspace packages) — backend/package.json's "files" field controls exactly
# which of backend's own source directories get copied in (see the note there).
RUN pnpm --filter @repo/backend deploy --prod --legacy /app

# --- runtime ---
# --- terminal: the Terminal's shells (OS5, 2026-12-10). tmux runs here, with Claude Code or Codex inside it, so
# rebuilding and restarting the app keeps them. Nothing from the app's build is in it: an update of the app leaves this
# image as it was, so compose doesn't replace its container. Node is here for npm (Claude Code, Codex) and the host.
FROM node:24-slim AS terminal
RUN apt-get update && \
    apt-get install -y --no-install-recommends git tmux ca-certificates openssh-client less procps && \
    rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 1001 orngpages && \
    useradd --system --uid 1001 --gid orngpages --no-create-home orngpages && \
    mkdir -p /data/terminal/projects /data/terminal/home /data/terminal/tmux && \
    chown -R orngpages:orngpages /data/terminal && chmod 700 /data/terminal/tmux
COPY backend/terminal-profile.sh /etc/profile.d/orngpages-terminal.sh
COPY backend/terminal-host.mjs /opt/orngpages/terminal-host.mjs
USER orngpages
ENV TMUX_TMPDIR=/data/terminal/tmux
CMD ["node", "/opt/orngpages/terminal-host.mjs"]

FROM node:24-slim AS runtime
# OPEN-SOURCE-PLAN OS5.3: ttyd for the builder's Terminal (self-hosted, TERMINAL_ENABLED), tmux, which keeps its
# shell running in the background, and git, which Claude Code and Codex use in the project folder. /data/terminal is
# the terminal volume's mount point (folders and the shell's HOME), owned by the app's user so a fresh volume starts
# writable.
COPY --from=ttyd /ttyd /usr/local/bin/ttyd
COPY backend/terminal-profile.sh /etc/profile.d/orngpages-terminal.sh
RUN apt-get update && \
    apt-get install -y --no-install-recommends git tmux ca-certificates && \
    rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 1001 orngpages && \
    useradd --system --uid 1001 --gid orngpages --no-create-home orngpages && \
    mkdir -p /data/terminal/projects /data/terminal/home /data/terminal/tmux && \
    chown -R orngpages:orngpages /data/terminal && chmod 700 /data/terminal/tmux
WORKDIR /app
COPY --from=build --chown=orngpages:orngpages /app .
COPY --chown=orngpages:orngpages backend/docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh
USER orngpages
ENV NODE_ENV=production
# api, sites and apps each listen on their own port (API_PORT/SITES_PORT/APPS_PORT); the worker has no HTTP port.
EXPOSE 3000 3001 3002

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["api"]

# --- worker: the runtime plus Chromium, for the agent's visual check (CHAT-RELIABILITY-PLAN R2.1).
# Only the worker takes screenshots, so api and sites stay slim. Build with `--target worker`.
FROM runtime AS worker
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium && \
    chmod -R o+rx /ms-playwright && \
    rm -rf /var/lib/apt/lists/*
USER orngpages
CMD ["worker"]

# The default target (no `--target`): the slim image for api and sites.
FROM runtime AS app
