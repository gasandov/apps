# 0005. Better Auth on Cloudflare for sign-in

- **Date:** 2026-12-18
- **Status:** Accepted; amended by [0024](0024-sync-code-and-google.md) (a sync code is offered next to Google)
- **Decided by:** owner

## Context
The Recipes app needs user accounts (personal use first, other users later). The backend is Cloudflare (0004), which has no built-in sign-in.

## Options considered
1. **Better Auth** — open-source library running in our Worker, users in D1. Free, no user cap.
2. **Clerk** — hosted, free up to 50,000 monthly users, another vendor.
3. **Firebase Auth** — hosted by Google, free for typical use, adds a Google Cloud project.

## Decision
Better Auth on Cloudflare. Google sign-in now. Sign in with Apple once the owner has an Apple Developer membership (US$99/year), which it requires.

## Consequences
Sign-in is optional (see 0008): it is only used to sync across devices. We own session handling and must keep the library updated. The same setup is reusable in future apps.
