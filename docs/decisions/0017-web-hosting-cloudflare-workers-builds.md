# 0017. Web hosting: Cloudflare Workers static assets, built by Workers Builds

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
Milestone 1, task 11: put the web build of `apps/recipes` (`expo export --platform web`, static output in `dist`) on Cloudflare's free plan, as ADR 0004 chose Cloudflare. The owner prefers free tools, lean CI and no secrets in the repo.

## Options considered
1. **Workers static assets + GitHub Action:** free; a workflow deploys on merge to `main` (about 2 minutes per merge, path-filtered); needs a Cloudflare API token stored as a GitHub secret.
2. **Workers static assets + Workers Builds (Cloudflare's Git integration):** free; Cloudflare builds and deploys from `main`; no GitHub Actions minutes and no token in GitHub.
3. **Cloudflare Pages:** free, but Cloudflare now points new projects to Workers.

## Decision
The owner chose option 2 on 2026-12-20. The app is served from a free `*.workers.dev` URL; a custom domain is not needed now.

## Consequences
- `apps/recipes/wrangler.jsonc` describes the Worker (static assets from `dist`, app shell fallback for deep links).
- The project is connected once in the Cloudflare dashboard ([setup](../hosting.md)). No workflow is added, so CI cost stays at zero.
- Workers Builds needs read access to the repository through the Cloudflare GitHub app. Builds run on Cloudflare's free build quota.
- The backend (Workers, D1, R2, Durable Objects) will live in separate Workers in later milestones.
