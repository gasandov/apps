# 0023. Automatic import from a Facebook or Instagram link

- **Date:** 2026-12-22
- **Status:** Proposed (the provider and the open points below still need the owner's OK)
- **Decided by:** owner (order, comment cap, notifications); provider and job runner pending

## Context
[0007](0007-assisted-import.md) chose assisted import and ruled out scraping. The owner wants a link-only import anyway, for public posts only, and accepts the risk. Tests on one public Facebook reel (2026-12-22):
- A plain fetch of the page gives the title and a one-line description only. No video link, no comments.
- Bright Data's "post by URL" scraper (about 1 minute) returns the caption and a direct video file link.
- Bright Data's comments scraper returns comment text. With `limit_per_input: 5` it returned exactly 5 comments, but the job took about 17 minutes.
- The test reel had no speech (Whisper answered only its made-up "Gracias por ver el video"); its recipe was in the creator's first comment.
- Instagram and a reel with spoken audio are not tested yet.

## Decision
- **Order (owner):** caption first; if it has no recipe, the video's audio through Whisper; if still none, the first 5 comments. Each step runs only when the one before found nothing, to save cost and time.
- **Async (owner):** the import runs as a background job. The app says it is working and notifies the user when the draft is ready.
- **Notifications (owner):** both an in-app notice with a badge on the recipe list, and phone push. In-app comes first; push follows (Expo push, needs a development build, no web).
- **Scope:** public posts only. No logins, no accounts, no getting around blocks. If a step finds nothing, the existing manual fallback applies.
- 0007 stays in force for everything else; this adds an automatic path next to text, screenshot and video.

## Still open (ask the owner before building)
- Provider: Bright Data (free tier 5,000 records a month, about $1.50 per 1,000 after) is the proposal; Apify is the alternative.
- Where the job runs on the Cloudflare free plan and how its result is stored.
- Daily limit and cost cap per device, and whether the guest guard counts this as an import.
- Instagram support, after testing it.

## Consequences
- A third-party service sees the links users import, and its API key lives only as a Worker secret.
- Meta's terms risk stays with the owner, as accepted.
- Comments are slow (minutes), so the flow cannot be synchronous.
