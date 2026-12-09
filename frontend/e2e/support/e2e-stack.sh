#!/usr/bin/env bash
# Boots an isolated backend for the Playwright suite (F13.5): its own database (`orngpages_e2e`), its own Redis
# database, its own ports, and the scripted stand-in model (AI_FAKE_MODEL), so it never touches the dev data or
# pays for AI calls. Runs next to a normal `./run.sh dev` without clashing.
set -euo pipefail
cd "$(dirname "$0")/../../.."

docker compose -f docker-compose.yml --env-file .env.dev up -d --wait

export APP_ENV=dev
export AI_FAKE_MODEL=true
export API_PORT=3100
export SITES_PORT=3101
export SITES_PORT_PUBLIC=3101
export APP_URL=http://localhost:5280
export API_URL=http://localhost:3100
export DATABASE_URL=postgresql://orngpages:orngpages@localhost:55433/orngpages_e2e
export REDIS_URL=redis://localhost:56380/5
export WORKER_METRICS_PORT=0
# SIGNUP-ABUSE-PLAN S9.3: the specs sign up with made-up domains (example.com publishes a null MX).
export SIGNUP_REQUIRE_MX=false
# MCP-FIRST-PLAN MF5.5: the MCP server, for the flow that drives the dashboard from a connected app.
export MCP_SERVER_ENABLED=true

docker compose -f docker-compose.yml --env-file .env.dev exec -T postgres \
  psql -U orngpages -d orngpages -tc "SELECT 1 FROM pg_database WHERE datname = 'orngpages_e2e'" | grep -q 1 ||
  docker compose -f docker-compose.yml --env-file .env.dev exec -T postgres \
    psql -U orngpages -d orngpages -c "CREATE DATABASE orngpages_e2e"

# Fresh rate-limit counters and queues each run: auth allows 10 signups a minute per IP, and every spec signs up.
docker compose -f docker-compose.yml --env-file .env.dev exec -T redis redis-cli -n 5 FLUSHDB >/dev/null

pnpm --filter @repo/backend db:migrate
pnpm --filter @repo/backend db:seed

cd backend
exec npx concurrently -k -n api,worker,sites \
  "node --enable-source-maps dist/cloud/main.js" \
  "node --enable-source-maps dist/cloud/main-worker.js" \
  "node --enable-source-maps dist/cloud/main-sites.js"
