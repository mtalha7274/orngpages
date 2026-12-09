#!/usr/bin/env bash
# Runs the whole stack locally: infrastructure (docker compose) + frontend + admin dashboard + OrngBot app (where this
# checkout has it) + backend
# (api, worker, sites).
#
# Usage: ./run.sh [dev|prod] [--skip-docker] [--skip-install]
#   dev             hot-reload dev servers with the .env.dev files (default)
#   prod            production build, then compiled backend + built dashboard with the .env.prod files
#   --skip-docker   don't start Postgres/Redis/S3 (use when they're already running elsewhere)
#   --skip-install  skip `pnpm install` and the Chromium download
#
# Ctrl+C stops the apps. Containers keep running; stop them with `docker compose down`.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

APP_ENV=dev
SKIP_DOCKER=false
SKIP_INSTALL=false
for arg in "$@"; do
  case "$arg" in
    dev | prod) APP_ENV="$arg" ;;
    --skip-docker) SKIP_DOCKER=true ;;
    --skip-install) SKIP_INSTALL=true ;;
    -h | --help)
      sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (see ./run.sh --help)" >&2
      exit 1
      ;;
  esac
done

info() { printf '\033[1;34m▸\033[0m %s\n' "$1"; }
fail() {
  printf '\033[1;31m✖\033[0m %s\n' "$1" >&2
  exit 1
}

url_port() {
  local url="$1" fallback="$2" port
  port="$(printf '%s' "$url" | sed -nE 's#^[^:]+://[^/:]+:([0-9]+).*#\1#p')"
  printf '%s' "${port:-$fallback}"
}

file_env() {
  local file="$1" key="$2" default="$3" value=""
  if [ -f "$file" ]; then
    value="$(sed -n "s/^${key}=//p" "$file" | tail -1 | tr -d '\r')"
  fi
  printf '%s' "${value:-$default}"
}

# Empty when lsof can't see the listener (e.g. another macOS user's process); never fails, so `set -e` doesn't
# end the script silently before the conflict is reported.
port_occupant() {
  { lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null || true; } | awk 'NR==2 { print $1 " (pid " $2 ")" }'
}

listen_pids() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | sort -u || true
}

pid_cwd() {
  lsof -a -p "$1" -d cwd -Fn 2>/dev/null | awk '/^n/ { print substr($0, 2); exit }'
}

# Stop listeners whose cwd is this repo (a previous ./run.sh / pnpm dev left running).
stop_repo_listeners() {
  local port="$1" pid cwd waited=0
  command -v lsof >/dev/null || return 0
  for pid in $(listen_pids "$port"); do
    [ -n "$pid" ] || continue
    cwd="$(pid_cwd "$pid")"
    case "$cwd" in
      "$ROOT_DIR" | "$ROOT_DIR"/*)
        info "Stopping leftover process on port $port (pid $pid)"
        kill "$pid" 2>/dev/null || true
        waited=1
        ;;
    esac
  done
  if [ "$waited" = 1 ]; then
    for _ in $(seq 1 15); do
      nc -z 127.0.0.1 "$port" >/dev/null 2>&1 || return 0
      sleep 0.2
    done
  fi
}

report_conflicts() {
  local conflict
  if [ "${#conflicts[@]}" -gt 0 ]; then
    for conflict in "${conflicts[@]}"; do
      printf '\033[1;31m✖\033[0m %s\n' "$conflict" >&2
    done
    exit 1
  fi
}

command -v node >/dev/null || fail "Node.js is not installed (Node 24+ required, see .nvmrc)."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "Node 24+ is required (found $(node -v))."
command -v pnpm >/dev/null || fail "pnpm is not installed. Run: corepack enable"

export APP_ENV
ENV_FILE=".env.$APP_ENV"

# First run: create env files from the examples (or adopt a legacy .env as .env.dev). Existing files are never
# overwritten.
for dir in . backend frontend; do
  if [ ! -f "$dir/$ENV_FILE" ]; then
    if [ "$APP_ENV" = dev ] && [ -f "$dir/.env" ]; then
      mv "$dir/.env" "$dir/$ENV_FILE"
      info "Renamed $dir/.env to $dir/$ENV_FILE"
    else
      cp "$dir/.env.example" "$dir/$ENV_FILE"
      # OPEN-SOURCE-PLAN OS1.3.8: the hosted product's keys have their own example.
      if [ -f "$dir/.env.cloud.example" ]; then
        printf '\n' >>"$dir/$ENV_FILE"
        cat "$dir/.env.cloud.example" >>"$dir/$ENV_FILE"
      fi
      info "Created $dir/$ENV_FILE from $dir/.env.example"
    fi
  fi
done

# shellcheck disable=SC1090
. "./$ENV_FILE"

if [ "$SKIP_INSTALL" = false ]; then
  info "Installing dependencies"
  pnpm install
  # The worker's screenshots, card pictures, visual checks and app tests, and the browser tests, all need Playwright's
  # Chromium. Fast when it's already there. Without it those quietly do nothing until the worker restarts, so say so
  # loudly, but don't stop the stack for it (no network, say).
  info "Checking the browser for screenshots and tests (Playwright Chromium)"
  pnpm setup:browser || printf '\033[1;33m!\033[0m %s\n' \
    "Chromium didn't install: screenshots, card pictures and app tests won't work. Run: pnpm setup:browser" >&2
fi

if [ "$SKIP_DOCKER" = false ]; then
  command -v docker >/dev/null || fail "Docker is not installed. Install Docker Desktop, or run with --skip-docker."
  # Docker Desktop's credential helpers aren't always on PATH in non-login shells.
  if [ -d /Applications/Docker.app/Contents/Resources/bin ]; then
    export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
  fi
  if ! docker info >/dev/null 2>&1; then
    if [ "$(uname)" = "Darwin" ] && [ -d /Applications/Docker.app ]; then
      info "Starting Docker Desktop"
      open -a Docker
      for _ in $(seq 1 60); do
        docker info >/dev/null 2>&1 && break
        sleep 2
      done
    fi
    docker info >/dev/null 2>&1 || fail "Docker isn't running. Start it and try again, or use --skip-docker."
  fi
  # Fail early with a clear hint if a host port is taken by something other than our own containers.
  running_services="$(docker compose --env-file "$ENV_FILE" ps --status running --services 2>/dev/null || true)"
  conflicts=()
  for entry in "postgres POSTGRES_PORT 5432" "redis REDIS_PORT 6379" "s3 S3_PORT 9000" "s3 S3_CONSOLE_PORT 9001"; do
    read -r service var default <<<"$entry"
    port="${!var:-$default}"
    if ! grep -qx "$service" <<<"$running_services" && command -v nc >/dev/null && nc -z 127.0.0.1 "$port" >/dev/null 2>&1; then
      occupant="$(port_occupant "$port")"
      if [ -n "$occupant" ]; then
        conflicts+=("Port $port ($service) is already in use by $occupant. Set $var to a free port in $ENV_FILE and update backend/$ENV_FILE to match.")
      else
        conflicts+=("Port $port ($service) is already in use. Set $var to a free port in $ENV_FILE and update backend/$ENV_FILE to match.")
      fi
    fi
  done
  report_conflicts

  info "Starting local infrastructure (Postgres, Redis, S3 storage)"
  docker compose --env-file "$ENV_FILE" up -d --wait
fi

dashboard_port="$(url_port "${APP_URL:-}" 5173)"
admin_port="$(url_port "${ADMIN_URL:-}" 5174)"
assistant_port="$(url_port "${ASSISTANT_APP_URL:-}" 5177)"
api_port="$(file_env "backend/$ENV_FILE" API_PORT "$(url_port "${API_URL:-}" 3000)")"
sites_port="$(file_env "backend/$ENV_FILE" SITES_PORT "${SITES_PORT_PUBLIC:-3001}")"

# OPEN-SOURCE-PLAN OS3.7.4: the OrngBot app is the hosted product's; the public repo has no assistant-app/.
has_orngbot=false
[ -d assistant-app ] && has_orngbot=true

ports=("dashboard ${dashboard_port} Set APP_URL in $ENV_FILE to http://localhost:<free-port> (Vite binds that port)."
  "admin ${admin_port} Set ADMIN_URL in $ENV_FILE to http://localhost:<free-port> (Vite binds that port)."
  "api ${api_port} Set API_PORT in backend/$ENV_FILE and API_URL in $ENV_FILE to a free port."
  "sites ${sites_port} Set SITES_PORT in backend/$ENV_FILE and SITES_PORT_PUBLIC in $ENV_FILE to a free port.")
if [ "$has_orngbot" = true ]; then
  ports+=("orngbot ${assistant_port} Set ASSISTANT_APP_URL in $ENV_FILE to http://localhost:<free-port> (Vite binds that port).")
fi

conflicts=()
for entry in "${ports[@]}"; do
  read -r name port hint <<<"$entry"
  stop_repo_listeners "$port"
  if command -v nc >/dev/null && nc -z 127.0.0.1 "$port" >/dev/null 2>&1; then
    occupant="$(port_occupant "$port")"
    if [ -n "$occupant" ]; then
      conflicts+=("Port $port ($name) is already in use by $occupant. $hint")
    else
      conflicts+=("Port $port ($name) is already in use. $hint")
    fi
  fi
done
report_conflicts

if [ "$APP_ENV" = prod ]; then
  info "Building and starting frontend and backend in production mode (Ctrl+C to stop)"
else
  info "Starting frontend and backend in dev mode (Ctrl+C to stop)"
fi
cat <<URLS
    Dashboard    ${APP_URL:-http://localhost:5173}
    Admin        ${ADMIN_URL:-http://localhost:5174}  ($APP_ENV data; login from backend/$ENV_FILE ADMIN_*)
URLS
if [ "$has_orngbot" = true ]; then
  echo "    OrngBot      ${ASSISTANT_APP_URL:-http://localhost:5177}"
fi
cat <<URLS
    API          ${API_URL:-http://localhost:3000}/api/v1/health
    Sites host   http://localhost:${sites_port}/_health
URLS
if [ "$APP_ENV" = prod ]; then
  exec pnpm start
fi
exec pnpm dev
