#!/bin/sh
# B15.1.1: one image, four processes. `docker run <image> api|worker|sites|apps` (defaults to `api` via the
# Dockerfile's CMD). Migrations are run as a separate release step (B15.3.1), never automatically here.
set -eu

# OPEN-SOURCE-PLAN OS2.1: the hosted entries when the image has them (dist/cloud), else the core's. A self-hosted
# install built from this repo forces the core's with ORNGPAGES_EDITION=self-hosted, as the dashboard's build does.
entries=dist
if [ -f dist/cloud/main.js ] && [ "${ORNGPAGES_EDITION:-}" != "self-hosted" ]; then
  entries=dist/cloud
fi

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
