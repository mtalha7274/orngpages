#!/usr/bin/env bash
# One migration pass before launching any of the development servers or watchers.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ "${APP_ENV:-dev}" != dev ]; then
  printf 'Development startup requires APP_ENV=dev. Use the production deployment flow for production.\n' >&2
  exit 1
fi

export APP_ENV=dev
printf 'Applying pending database migrations before starting development services…\n'
exec pnpm db:migrate
