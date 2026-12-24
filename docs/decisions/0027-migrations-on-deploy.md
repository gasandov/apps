# 0027. Apply database migrations when deploying

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** owner

## Context
Each new SQL file in `apps/recipes-api/migrations/` had to be applied by hand, from the PR's branch, before merging. That is easy to forget or to do in the wrong order. The owner wants it to be automatic.

## Options considered
1. **In Cloudflare's deploy command.** Workers Builds already deploys the API after each merge ([0017](0017-web-hosting-cloudflare-workers-builds.md)). Free, a few seconds more of build time. Needs D1 permission on the build's token.
2. **A GitHub Actions workflow.** Free while the repo is public, about 1 minute per run. Needs a Cloudflare token stored in GitHub, and nothing makes Cloudflare's own deploy wait for it.
3. **By hand, as before.** Free, but easy to get wrong.

## Decision
Option 1. The deploy command is `pnpm run deploy`, which applies the pending migrations and then deploys.

## Consequences
- Nobody runs commands for a migration, and the order is always right. If a migration fails, the new version is not deployed.
- Merging changes the live database, so the PR review is the last check. The previous version must keep working with the new tables; deleting or rewriting data needs the owner's explicit approval. The rules are in [hosting.md](../hosting.md#database-d1).
- The build's token can now change the database, so it isn't shared with other builds, and preview builds stay off. The script refuses to run outside the build of `main`, so nobody deploys with it by hand.
