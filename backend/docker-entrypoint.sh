#!/bin/sh
# B15.1.1: one image, four processes. `docker run <image> api|worker|sites|apps` (defaults to `api` via the
# Dockerfile's CMD). Migrations are run as a separate release step (B15.3.1), never automatically here.
set -eu

entries=dist

case "${1:-api}" in
  api)
    exec node --enable-source-maps "$entries/main.js"
    ;;
  worker)
    exec node --enable-source-maps "$entries/main-worker.js"
    ;;
  sites)
    exec node --enable-source-maps "$entries/main-sites.js"
    ;;
  apps)
    # DYNAMIC-SITES-PLAN DY1.5: the App API (/_api/* on site hosts). One entry for both editions.
    exec node --enable-source-maps dist/main-apps.js
    ;;
  node)
    # One-off commands on the server: `docker compose run --rm api node dist/scripts/<script>.js`.
    exec "$@"
    ;;
  *)
    echo "Unknown service '$1' — expected api, worker, sites, apps or node <script>" >&2
    exit 1
    ;;
esac
