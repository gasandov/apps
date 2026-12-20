# 0021. Guest guard: Durable Object counter, limits and Turnstile on phones

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decided by:** owner

## Context
CHEF and import are open to guests ([0008](0008-local-first-optional-sign-in.md)), so the API needs a per-device daily limit and a bot check to protect the free AI quota.

## Options considered
- **Counter storage:** Durable Object per device (exact, atomic, free), D1 table (not atomic under bursts), Workers KV (eventually consistent, 1,000 free writes a day).
- **Limits:** 20 CHEF + 5 imports, 10 CHEF + 3 imports, 5 CHEF + 2 imports.
- **Turnstile on phones:** hidden web view in managed mode, web view with visible checkbox, skip on phones.

## Decision
- One SQLite-backed Durable Object per device ID (`DeviceCounter`), counted per UTC day.
- First limits per device per day: **10 CHEF requests, 3 imports**, set by `CHEF_DAILY_LIMIT` and `IMPORT_DAILY_LIMIT` in `wrangler.jsonc`.
- Turnstile runs on phones in a hidden web view, managed mode (built in the app client, task 6).

## Consequences
- Requests carry `X-Device-Id` (UUID) and `X-Turnstile-Token`. Replies: 400 bad ID, 403 bot check failed, 429 limit reached.
- Failed bot checks are not counted. The secret `TURNSTILE_SECRET` is a Worker secret, never in the repo.
- A new device ID resets a device's count, so Turnstile is what makes that costly.
