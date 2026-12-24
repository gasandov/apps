# 0023. Automatic import from a Facebook or Instagram link

- **Date:** 2026-12-22
- **Status:** Proposed (the points under "Still open" need the owner's OK)
- **Decided by:** owner (provider, order, comment cap); the rest pending

## Context
[0007](0007-assisted-import.md) chose assisted import and ruled out scraping. The owner wants a link-only import anyway, for public posts only, and accepts the risk. Tests on one public Facebook reel (2026-12-22):
- A plain fetch of the page gives the title and a one-line description only. No video link, no comments.
- Bright Data's "post by URL" scraper (about 1 minute) returns the caption and a direct video file link.
- Bright Data's comments scraper returns comment text. With `limit_per_input: 5` it returned exactly 5 comments, but the job took about 17 minutes.
- Apify, same reel and 5-comment cap (single run): post details in about 3 seconds, 5 comments in about 8 seconds, full recipe in the first comment. About $0.02 per import, so about 250 imports on its $5 of free usage a month (Bright Data: about 800 on 5,000 free records, but 17 minutes).
- The test reel had no speech (Whisper answered only its made-up "Gracias por ver el video"); its recipe was in the creator's first comment.
- Instagram, tested with Apify on one public reel (reported by the Apify test thread): the post call took about 6 seconds (about $0.0027) and returned the full caption, the video link and the first and latest comments. The separate 5-comment call took about 6 seconds (about $0.013) and may not be needed for Instagram. Private posts, non-reel posts and a caption that holds a real recipe were not tested.
- A reel with spoken audio is not tested yet.

## Decision
- **Order (owner):** caption first; if it has no recipe, the video's audio through Whisper; if still none, the first 5 comments. Each step runs only when the one before found nothing, to save cost and time.
- **Provider (owner, 2026-12-22):** Apify first, for its speed. Bright Data joins later as a fallback once Apify's free usage runs out, giving about 1,000 free imports a month together. Both sit behind one small interface.
- **Two steps (owner, 2026-12-22):** (1) now: Apify only, the user waits on the import screen (about 10 seconds); (2) later, when use nears about 250 imports a month: add Bright Data, whose comments take about 17 minutes, so that step also needs the background job and notifications. The owner's earlier choice of in-app and push notices applies to step 2: in-app first, then push (Expo push, development build, no web). For the background job, the proposal is that the provider calls a Worker address when done and the result is stored in D1.
- **Scope:** public posts only. No logins, no accounts, no getting around blocks. If a step finds nothing, the existing manual fallback applies.
- 0007 stays in force for everything else; this adds an automatic path next to text, screenshot and video.

## Limits (owner, 2026-12-22)
- Share the guest guard's 3 imports per device per day.
- Pause automatic import for everyone once **$4 of Apify usage** is spent in a month, leaving $1 of the free $5 (about 200 Facebook imports; owner, 2026-12-22), then offer manual entry. The amount is one Worker setting (`AUTO_IMPORT_MONTHLY_BUDGET_USD`, default 4) so it is easy to change.
- The old 4,000-record pause was a Bright Data figure and no longer applies.

## Still open (ask the owner before building)
- Instagram support: built in A5 with the post scraper only. Tested: reels, a carousel post and a missing post. Not tested: a private post (no link to try) and a caption holding a full recipe.

## Consequences
- Apify sees the links users import, and its API key lives only as a Worker secret.
- Meta's terms risk stays with the owner, as accepted.
- Apify answered in seconds on one reel; Bright Data's comments took minutes. Speed with other posts is untested.
