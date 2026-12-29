# 0034. Photos in the cloud, within what is free

- **Date:** 2026-12-28
- **Status:** Accepted
- **Decided by:** owner

## Context
With sync on, photos go to Cloudflare R2 (task S8). It gives 10 GB, a million writes and 10 million reads free each month, charges for more, and has no way to stop there. The cost must stay at US$0. A photo with its thumbnail takes about 0.6 MB (an estimate), so 8 GB are some 13,000 photos, or 130 people with 100 each.

## Options considered
**When the 8 GB are full**
1. **New photos stay on their device:** US$0.
2. **Pay R2:** US$0.0185 per GB a month for new subscriptions (Cloudflare's page, 2026-12-28). A thousand people with 100 photos each would take 60 GB, about US$0.93 a month.
3. **Smaller photos** (1,200 px instead of 1,600): about double the people.

**How much a space may take**
1. **600 MB, about 1,000 photos:** a full space can have a photo in every recipe, but 14 hostile spaces that fill up leave no room for anyone else.
2. **300 MB:** it takes 27 of them, but a large collection doesn't fit.

**The photo of a recipe that is really deleted**
1. **Keep it about 30 days more** in the cloud, where no app shows it, for a device that was offline and recovered the recipe.
2. **Delete it right away.**

## Decision
The owner chose:

- **New photos stay on their device** once the 8 GB are full, and recipes go on syncing. Ask again at about 6 GB.
- **600 MB per space.**
- **Delete the photo right away** when its recipe is really deleted, with «Eliminar para siempre» or by itself after 60 days ([0031](0031-recently-deleted.md)).

A replaced photo keeps its own 30 days and then goes. Only a photo that nobody can explain, uploaded without its recipe knowing or left by an older app, waits 30 days without being used. One that another recipe of the space still uses is never deleted.

The limits follow from what is free (how they work: [hosting.md](../hosting.md#photos-r2)):

| Limit | Value |
| --- | --- |
| All photos | 8 GB |
| Photos of a space | 600 MB |
| Uploads a day | 300 per space, 5,000 for everyone |
| Downloads a day | 3,000 per space, 25,000 for everyone |
| One photo | 3 MB, and 500 KB its thumbnail |

## Consequences
- «Right away» is when the device that deletes the recipe syncs. If the cloud fails at that moment, it is the next time that a device of the space connects. The texts must not promise more.
- A device that recovers a recipe offline, after another one really deleted it, loses the recipe as before ([0031](0031-recently-deleted.md)), and the cloud no longer has its photo.
- With 100 photos each, 100 people need at least two days to upload them all the first time.
- When the cloud is full, a new photo is only on the device that took it, and in its backups.
