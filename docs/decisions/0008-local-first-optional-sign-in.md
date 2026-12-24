# 0008. Local-first data, sign-in only for sync

- **Date:** 2026-12-18
- **Status:** Accepted; amended by [0024](0024-sync-code-and-google.md) (sync no longer requires signing in)
- **Decided by:** owner

## Context
The owner dislikes apps that force sign-up before use. Accounts should only be needed to sync recipes across devices.

## Decision
The Recipes app stores all data on the device and works fully without an account. Signing in (0005) is optional and only turns on sync with the Cloudflare backend. On first sign-in, local data is uploaded and linked to the account. Signing out keeps local data.

## Consequences
- Every record needs a client-generated UUID; sync and conflict handling use TinyBase (0009).
- On-device storage and sync: TinyBase with Cloudflare Durable Objects (0009).
- Server features (CHEF, import) are open to guests with a daily limit per device and Cloudflare Turnstile bot checks.
- Uninstalling the app without signing in loses the data; the app should say so in Ajustes.
