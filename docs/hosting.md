# Web hosting (Recipes)

The web app is a static export served by a Cloudflare Worker (free plan). Cloudflare builds it from `main` with Workers Builds; see [ADR 0017](decisions/0017-web-hosting-cloudflare-workers-builds.md). Nothing secret is stored in this repo.

## One-time setup (owner, in the Cloudflare dashboard)
1. Workers & Pages → Create → Import a repository → install the Cloudflare GitHub app on `gasandov/apps` (only this repository).
2. Project name `recipes`. Root directory `apps/recipes`.
3. Build command: `cd ../.. && pnpm install --frozen-lockfile && cd apps/recipes && pnpm build:web`
4. Deploy command: `npx wrangler deploy`
5. Build watch paths: include `apps/recipes/*`, `pnpm-lock.yaml` (skips builds for docs-only changes).
6. Environment variable (build): `NODE_VERSION` = `22`.
7. Save and deploy. The URL looks like `https://recipes.<account>.workers.dev`.

## Checks after a deploy
- The home page loads and sample recipes appear.
- Open a recipe, then reload the page on `/recipes/<id>`: the app must open, not a 404.
- Light and dark mode, and a phone-width window.

## Rollback
Workers & Pages → recipes → Deployments → pick a previous deployment → Rollback.

## Local preview
`pnpm --filter @apps/recipes build:web` then `npx wrangler dev` inside `apps/recipes`.

## CHEF API (`apps/recipes-api`)
A second Worker, `recipes-api`, serves the CHEF API (Hono, [ADR 0020](decisions/0020-chef-api-hono-and-folder.md)). `GET /health` answers `{"status":"ok","service":"recipes-api"}`.

One-time setup (owner): create a second Workers Builds project from the same repository. Name `recipes-api`, root directory `apps/recipes-api`, build command `cd ../.. && pnpm install --frozen-lockfile`, deploy command `npx wrangler deploy`, watch paths `apps/recipes-api/*` and `pnpm-lock.yaml`, build variable `NODE_VERSION` = `22`.

Local: `pnpm --filter @apps/recipes-api dev`, then open `http://localhost:8787/health`.

## Tokens and secrets
Two separate things, never mixed:

**Infra token (build and deploy tools only).** A Cloudflare custom token limited to the `apps` account, with an expiry date (renew whenever needed). Permissions: Account → Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Account Settings Read; User → User Details Read, Memberships Read (`wrangler` needs these two to find the account). No DNS or Zone permissions while we use `*.workers.dev`. Stored as the environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Never in the repo or in chat.

**CHEF at runtime (no Cloudflare token).**
- Workers AI (chat model and Whisper): the Worker uses the built-in `env.AI` binding declared in `wrangler.jsonc`. No token needed. A Workers AI Read token would only be needed if something outside Cloudflare called the AI directly, which our plan does not do.
- Claude Haiku: needs an Anthropic API key stored as a Worker secret (`wrangler secret put ANTHROPIC_API_KEY`). Set a monthly spend limit in the Anthropic console.

## Sync database (D1)
The sync routes (`/sync/*`, [0024](decisions/0024-sync-code-and-google.md)) store spaces, code hashes and device tokens in the D1 database `recipes-sync`. Create it once, then apply the migrations in `apps/recipes-api/migrations/`:

```
cd apps/recipes-api
pnpm exec wrangler d1 create recipes-sync      # prints the database_id
# put that id in wrangler.jsonc (d1_databases[0].database_id; an id is not a secret)
pnpm exec wrangler d1 migrations apply recipes-sync --remote
```
The second migration adds the single-use tickets for the sync WebSocket. The sync rooms themselves are Durable Objects (`SyncSpace`, free SQLite storage), created by the Worker's own deploy, so there is nothing else to set up.

The Worker also needs the existing `TURNSTILE_SECRET`. Do this before the Worker is deployed with the sync routes: `wrangler deploy` fails while `database_id` is still the placeholder.
