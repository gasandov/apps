# 0022. CHEF app client: web view bot check, API address, usage in Ajustes

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decided by:** owner

## Context
Task 6 of milestone 2 connects the app to the CHEF API ([0020](0020-chef-api-hono-and-folder.md), [0021](0021-guest-guard-counter-and-limits.md)). The API needs a device ID and a Turnstile token on every CHEF request.

## Options considered
- **Bot check on phones:** add `react-native-webview` (free, supported by Expo) or skip the check on phones (anyone could script the API).
- **Offline or API down:** show a message and let the user tap again, or retry once automatically.
- **API address:** `EXPO_PUBLIC_API_URL` with the live URL as default, or a fixed constant.
- **Ajustes:** show how many CHEF requests are left today (needs `GET /chef/usage`), or show nothing.

## Decision
- Phones run Turnstile in a hidden `react-native-webview`; it shows itself only when Cloudflare needs a tap. Web uses Cloudflare's script.
- No retries and no queue: a typed error (`offline`, `daily_limit`, `bot_check`, `no_match`, `unavailable`, `invalid`) maps to a Spanish message and the user taps again.
- `EXPO_PUBLIC_API_URL` overrides the default live URL.
- Ajustes shows the remaining daily requests, read by `GET /chef/usage` (device ID only, no bot check, never counts).
- The CHEF model stays a Worker setting (`CHEF_PROVIDER`); the app has no model picker.

## Consequences
- New dependency: `react-native-webview`.
- The API now sends CORS headers for the web app's origin and `http://localhost:8081`.
- The device ID lives in device key-value storage, not in the synced TinyBase store, so each device keeps its own count.
