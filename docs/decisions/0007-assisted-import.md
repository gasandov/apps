# 0007. Assisted recipe import from Instagram and Facebook

- **Date:** 2026-12-18
- **Status:** Accepted (an automatic path was added later, see [0023](0023-automatic-import-from-link.md))
- **Decided by:** owner

## Context
The original idea read a post's caption, then its first comments, then its audio. Meta's official APIs don't allow reading another account's caption, comments or video for this purpose: oEmbed is for display only and needs app review and business verification, comments of other accounts are unavailable, and video links are withheld when downloads are off.

## Options considered
1. **Assisted import** — the user provides the link plus caption text, a screenshot or the saved video; AI extracts the recipe. Within Meta's terms, free.
2. **Third-party scraping service** (e.g. Apify) — automatic, paid per use, against Meta's terms, fragile.
3. **Our own scraper** — automatic, against Meta's terms, fragile, public code.

## Decision
Assisted import. Video audio is transcribed with Cloudflare Workers AI Whisper (free daily allowance).

## Consequences
No comment reading. Import needs AI vision (screenshots) and speech-to-text (videos). Uploaded media is deleted after processing. Revisit if Meta offers a suitable API.
