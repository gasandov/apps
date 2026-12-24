# 0009. TinyBase on device, synced through Cloudflare Durable Objects

- **Date:** 2026-12-18
- **Status:** Accepted; amended by [0024](0024-sync-code-and-google.md) (one room per sync space, not per signed-in user)
- **Decided by:** owner

## Context
The Recipes app is local-first (0008): data lives on the device (iOS, Android, web) and syncs across devices only after optional sign-in.

## Options considered
1. **TinyBase + Durable Objects** — open-source reactive store; persists with expo-sqlite on phones and browser storage on web; built-in CRDT sync (MergeableStore) through a Cloudflare Durable Object per signed-in user. Durable Objects (SQLite backend) are on the Workers Free plan: 100k requests/day, 5 GB.
2. **expo-sqlite + Drizzle, own sync to D1** — same SQL schema on device and server, full SQL; we write and maintain sync; web needs extra setup.

## Decision
TinyBase + Durable Objects.

## Consequences
- App data is modeled as TinyBase tables (rows of cells), queried with TinyBase queries rather than SQL.
- Conflict handling comes from TinyBase's CRDT instead of our own "latest `updated_at` wins" logic.
- Synced data lives in Durable Objects; D1 keeps sign-in data (Better Auth, 0005).
- The sync server only accepts a connection for the signed-in user's own room.
