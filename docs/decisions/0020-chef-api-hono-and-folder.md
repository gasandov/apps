# 0020. CHEF API: Hono in `apps/recipes-api`

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decided by:** owner

## Context
Milestone 2 adds the first server, a Cloudflare Worker for CHEF ([0004](0004-cloudflare-backend.md), [0006](0006-chef-ai-providers.md)).

## Options considered
1. **Hono** — free, tiny, built for Workers, typed routes.
2. **itty-router** — free, smaller, fewer helpers.
3. **No framework** — no dependency, but routing, CORS and errors by hand.
Folder: `apps/recipes-api` (own app, own deploy) or `packages/chef-api` (shared, more tangled).

## Decision
Hono, in `apps/recipes-api`.

## Consequences
The API deploys on its own through Workers Builds. Shared parts can move to `packages/` later if another app needs them.
