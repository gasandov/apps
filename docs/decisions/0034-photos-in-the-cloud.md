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

**What syncs of each photo** (after the rest, on the same day). A space already takes 98% of its limit with 900 full recipes, so each photo counts:
1. **A cell in the recipe, and a table only of the replaced photos:** about 909 full recipes with a photo, less with each replaced one. If two devices pick a photo at once, one of the two ids disappears until its device opens again, and a deleted recipe doesn't say which photo it had.
2. **The cell, and a row for every photo:** about 887. No id is lost, but the cell and the rows can say different things.
3. **Only the rows:** about 888.

## Decision
The owner chose:

- **New photos stay on their device** once the 8 GB are full, and recipes go on syncing. Ask again at about 6 GB.
- **600 MB per space.**
- **Delete the photo right away** when its recipe is really deleted, with «Eliminar para siempre» or by itself after 60 days ([0031](0031-recently-deleted.md)).

A replaced photo keeps its own days and then goes (see the amendment). Only a photo that nobody can explain, uploaded without its row, waits 30 days without being used. No two recipes share a photo, so deleting one never affects another.

- **Only the rows**, knowing that 888 full recipes with a photo fit and not 900, and that the photo shown is the one picked last, not the one uploaded last. This replaces the `remotePhoto` cell that [0013](0013-recipe-photos.md) and the spec had planned. The table is `recipePhotos`: the photo's id, its recipe, when it was picked, and since when it is replaced.
- **A photo that a person takes away** can be recovered for 30 days, like a replaced one.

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
- The recipes always go before their photos. In a space with no room for one more row, the photo stays on its device.
- A device that changes spaces uploads its photos again, as the new space doesn't have them. Until then, no row says there that it does.
- A replaced photo leaves its deleted row in the space, some 1,400 of its 49.5 million, until people change it for a new one.
- When the cloud is full, a new photo is only on the device that took it, and in its backups.

## Amendment: a replaced photo is really deleted after 37 days (2026-12-29)
On day 31, one device could delete a replaced photo for good while another, offline or a moment before, recovered it. The deletion wins, and the photo shown until then was already marked as replaced, so the recipe had none on any device. The options were:

1. **30 days exactly:** the photo takes up room for as long as the app promises, and that case stays.
2. **37 days:** the app still promises 30, and a hidden week lets a recovery arrive, as the 60 days of a recipe do ([0031](0031-recently-deleted.md)). Each replaced photo takes up its room for a week more.

The owner chose **37 days**, also for a photo that a person takes away. The app offers the recovery only within the 30, but one that arrives in that week counts. After day 37 the case is still possible, and then the photo shown until then can be recovered. The 30 days of a photo that nobody can explain stay as they are.
