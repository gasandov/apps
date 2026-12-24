#!/bin/sh
# Applies the pending migrations to the live database, then deploys (docs/hosting.md, ADR 0027).
# Only for Cloudflare's build of `main`: anywhere else, SQL nobody reviewed could reach live data,
# because Wrangler answers its own confirmation with "yes" when nobody is there to do it.
set -eu

if [ "${WORKERS_CI_BRANCH:-}" != main ]; then
  echo "Not deploying: this script only runs in Cloudflare's build of main. See docs/hosting.md." >&2
  exit 1
fi

wrangler d1 migrations apply recipes --remote
wrangler deploy
