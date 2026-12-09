# The self-hosted front door (OPEN-SOURCE-PLAN OS2.1): Caddy with a DNS module for the sites' wildcard certificate,
# plus the dashboard and admin pages, built for this install. Built by docker-compose.yml from the repo root.

# Caddy with the DNS provider for the wildcard certificate (Self-hosting guide: "Another DNS host").
FROM caddy:2-builder AS caddy
ARG CADDY_DNS_MODULE=github.com/caddy-dns/cloudflare
RUN xcaddy build --with ${CADDY_DNS_MODULE}

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
# Dependencies from the lockfile alone first, so this layer is reused until the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
# The dashboard bakes in the sites domain (the addresses it shows and frames). The core dashboard, whatever the
# checkout holds.
ARG ROOT_DOMAIN
ENV ROOT_DOMAIN=${ROOT_DOMAIN} \
    ORNGPAGES_EDITION=self-hosted \
    VITE_APP_ENV=production
RUN test -n "$ROOT_DOMAIN" || (echo 'ROOT_DOMAIN is missing: run ./setup.sh first' && exit 1)
RUN pnpm turbo run build --filter=@repo/frontend --filter=@repo/admin

FROM caddy:2-alpine
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=build /repo/frontend/dist /srv/web/frontend
COPY --from=build /repo/admin/dist /srv/web/admin
COPY self-hosting/Caddyfile /etc/caddy/Caddyfile
