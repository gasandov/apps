# Hosting (Recipes)

Everything runs in one Cloudflare account, and costs US$0 a month while it stays within what is free. Nothing secret is stored in this repo.

| Part | What it is | What it keeps |
| --- | --- | --- |
| `recipes` | The web app, a static export ([ADR 0017](decisions/0017-web-hosting-cloudflare-workers-builds.md)) | Nothing |
| `recipes-api` | The API ([ADR 0020](decisions/0020-chef-api-hono-and-folder.md)): CHEF, imports, sync, photos and Google | Nothing |
| Durable Objects | One room for each sync space, and the daily counters | The recipes in the cloud |
| D1 `recipes` | The database | Who may enter each space, and which photos there are |
| R2 `recipes-photos` | The bucket | The photos in the cloud |

Each device also has its own recipes, and works without any of this.

## When something is wrong

First open <https://recipes-api.apps-recipes-api.workers.dev/health>. It must say `"status":"ok"`. Daily limits start again at 00:00 UTC, which is 18:00 in central Mexico.

| What you see | What it probably is | What to do |
| --- | --- | --- |
| It broke right after a merge | The new version | [Go back](#go-back-to-the-version-before), then fix it with a PR |
| A merge changed nothing | The build failed, and the version before is still live | Cloudflare → the Worker → Deployments → the red build. If it was a migration, read [Database](#database-d1) |
| `/health` gives error 1027 | The 100,000 requests of the day ran out | It comes back by itself at 00:00 UTC. The home page still opens |
| `/health` is fine, but CHEF, imports and sync fail together | Durable Objects used up their day | The same. Then look at who writes so much |
| Only sync and photos fail; CHEF works | D1 is down or used up its day | The same |
| «Se alcanzó el límite de cambios de hoy» | That space wrote its 2,000 rows of today, or all together their 60,000 | Nothing: it goes on after 00:00 UTC |
| «Tu espacio en la nube está lleno» | About 900 full recipes, counting deleted ones | The card says how to go on in a new space ([why](#a-full-space)) |
| «Faltan N fotos por subir», for over a day | A daily limit of photos, or they were [stopped](#turn-off-photos) | Compare with [the limits](#limits-and-what-happens-at-each) |
| «Las fotos nuevas se quedan en este dispositivo» | The space has 600 MB of photos, or all together 8 GB | See how full it is, [below](#what-to-look-at-in-cloudflare). Recipes go on syncing |
| «Continuar con Google» isn't there | [`/sync/ways`](https://recipes-api.apps-recipes-api.workers.dev/sync/ways) doesn't say `"google":true` | Set the three secrets again: [auth-setup.md](auth-setup.md#6-give-the-secrets-to-cloudflare). In the phone app there is no button yet |
| Google fails for everyone | The client or its secret | The table in [auth-setup.md](auth-setup.md#7-check-it), and «Google sign-in failed» in the [logs](#logs-of-the-api) |
| An email from Cloudflare about the budget | R2 went over what is free | [Turn off photos](#turn-off-photos), then find out why: the API should have stopped before |
| Somebody else has the code | | In the app, «Generar código nuevo» disconnects every other device |
| Recipes are missing | | Look in «Eliminadas recientemente», on another device and in a backup. Change nothing in Cloudflare |

**Never** delete rows of D1, files of the bucket or Durable Objects by hand. R2 has no way back, and the photos of a space whose row is gone are deleted within hours.

### Turn off photos

At once and without a deploy, from `apps/recipes-api`. Nobody can upload or download any. Recipes go on syncing, nothing is deleted, and spaces can still be deleted. Each app keeps its photos and tries again the next day (UTC), or when it is opened again.

```sh
npx wrangler d1 execute recipes --remote --command "INSERT INTO photo_usage VALUES ('all', 0, '9999-12-31', 5000, 25000) ON CONFLICT (owner) DO UPDATE SET day = excluded.day, uploads = excluded.uploads, downloads = excluded.downloads"
```

To stop only uploads, put 0 instead of 25000: up to 25,000 downloads are still allowed, in all, until uploads are allowed again.

To allow them again:

```sh
npx wrangler d1 execute recipes --remote --command "UPDATE photo_usage SET day = '', uploads = 0, downloads = 0 WHERE owner = 'all'"
```

The two numbers are `DAILY_UPLOADS.all` and `DAILY_DOWNLOADS.all` in `apps/recipes-api/src/photos/limits.ts`: if they change, change them here.

### Turn off Google

From `apps/recipes-api`: `npx wrangler secret delete GOOGLE_CLIENT_ID`, which is a live deploy of the same code. Devices that are in a space stay in it, but whoever has no code and no device left can't get in until it is on again. Read [auth-setup.md](auth-setup.md#to-turn-it-off) first.

### Go back to the version before

Cloudflare → Workers & Pages → `recipes` or `recipes-api` → Deployments → the three dots of a version → Rollback. The next merge publishes `main` again, so revert the PR too.

[It changes only the code](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/): recipes, database and photos stay as they are. Cloudflare doesn't say what happens to secrets, so after going back in `recipes-api` look at `/sync/ways` too.

### What to look at in Cloudflare

Once a month is enough, or when something fails. Menus may change their names.

| Where | Normal | Worry when |
| --- | --- | --- |
| R2 → `recipes-photos` → Metrics: size | Under 8 GB | Over 7 GB: soon no photo will fit. Over 8.5 GB: something isn't being counted, so [turn off photos](#turn-off-photos) |
| R2: operations of the month | Under 310,000 writes and 0.9 million reads | Near a million writes or 10 million reads: from there on it charges |
| Durable Objects: rows written in a day | Under 60,000 | Over 75,000: rooms stop at 60,000, so something else is writing. At 100,000 CHEF, imports and sync stop |
| D1 → `recipes` → Metrics: rows in a day | Under 34,000 written | Over 70,000 written or 3 million read. At 100,000 or 5 million sync and photos stop |
| `recipes-api` → Metrics: requests and errors | Under 60,000 requests a day, few errors | Near 100,000, or errors that don't stop. **Exceeded CPU** (1102) when signing in: see [Google](#google-sign-in) |
| `recipes-api` → Observability | Empty, or a line now and then | Any of [these lines](#logs-of-the-api) again and again |

To see what the API counts for photos, and compare it with the size of the bucket: `npx wrangler d1 execute recipes --remote --command "SELECT * FROM photo_usage WHERE owner = 'all'"`.

## Limits, and what happens at each

Days are UTC. Whatever isn't sent stays on its device, and goes up later by itself unless the table says otherwise.

| Limit | Value | When it is reached |
| --- | --- | --- |
| CHEF, per device | 10 a day | CHEF says so, until the next day |
| Imports, per device | 3 a day | The same |
| Automatic import from a link | US$4 a month for everyone | It stops until the next month; the other ways of importing go on |
| New spaces | 3 a day per device, 20 per IP address | «Se alcanzó el límite de intentos de hoy» |
| Joining a space | 10 a day per device, 50 per IP address | The same |
| Starting with Google | 50 a day per IP address | The app says so, and the code still works |
| Changes of a space | 2,000 rows a day: about 150 full recipes | Sync waits until the next day |
| Changes of all spaces | 60,000 rows a day | The same, for everyone |
| Size of a space | About 900 full recipes, 888 with a photo | Sync stops until the person [goes on in a new space](#a-full-space) |
| Size of one text | About 120 KB in a recipe | Sync stops on that device, and names the recipe to shorten |
| Connections per device | 10 open, 200 tickets a day; the app connects by itself 150 times at most | Sync waits, or asks to close other tabs |
| Photo uploads | 300 a day per space, 5,000 for everyone | They go up the next day |
| Photo downloads | 3,000 a day per space, 25,000 for everyone | They come the next day. Thumbnails count too |
| Photos of a space | 600 MB, some 1,000 | New ones stay on their device, which tries once a day. The app says so and offers a backup |
| All photos | 8 GB, some 13,000 of 0.6 MB with their thumbnail (an estimate) | The same, for everyone |
| One photo | 3 MB, and 500 KB its thumbnail | It doesn't go up. The app makes them much smaller |

How long things last:

| What | How long |
| --- | --- |
| A deleted recipe | 30 days promised, deleted for good after 60 |
| A photo that was replaced or taken away | 30 days promised, deleted for good after 37 |
| A photo in the cloud that no device ever told of | 30 days |
| A deleted space | Gone at once, photos included; at most hours if something fails |
| Logs | 7 days at most |

The daily limits of CHEF, imports, spaces and Google, and the monthly one, are in `vars` of `apps/recipes-api/wrangler.jsonc`. The rest are constants in `src/photos/limits.ts`, `src/sync/` and `packages/shared`.

## Web app (`apps/recipes`)

Cloudflare builds it from `main` with Workers Builds.

**One-time setup** (done; owner, in the Cloudflare dashboard):

1. Workers & Pages → Create → Import a repository → install the Cloudflare GitHub app on `gasandov/apps` (only this repository).
2. Project name `recipes`. Root directory `apps/recipes`.
3. Build command: `cd ../.. && pnpm install --frozen-lockfile && cd apps/recipes && pnpm build:web`
4. Deploy command: `npx wrangler deploy`
5. Build watch paths: include `apps/recipes/*`, `packages/shared/*` and `pnpm-lock.yaml` (skips builds for docs-only changes).
6. Environment variable (build): `NODE_VERSION` = `22`.
7. Save and deploy. The URL looks like `https://recipes.<account>.workers.dev`.

**Checks after a deploy:**

- The home page loads and sample recipes appear.
- Open a recipe, then reload the page on `/recipes/<id>`: the app must open, not a 404.
- Light and dark mode, and a phone-width window.
- A file that doesn't exist, such as `/_expo/static/js/web/x.js`, answers 404 with `Cache-Control: no-store`, and a real one from that folder says `immutable`.

**What browsers keep.** Pages are checked again on every visit. Files with a hash in their name (`/_expo/static/`, `/assets/`) are kept for a year: the rule is in `apps/recipes/public/_headers`. If such a file is missing, as when a page is older or newer than the deploy, `apps/recipes/site/worker.ts` answers 404. Without it, Cloudflare would send the page in its place and browsers would keep that for a year under the name of the file. `Vary: Sec-Fetch-Mode`, in the same rule, is for a person who types the address of a missing file: they do get the page, and the browser doesn't give it to the app later as the file.

The Worker runs only for addresses with no file of their own that aren't opened as a page. So visits from current browsers use no requests of the free plan, which the API shares. Browsers that don't send `Sec-Fetch-*` headers and link previews do use one for each deep link, such as `/recipes/<id>`, and get Cloudflare's error 1027 once the daily limit is used up. Accepted: they are few, and the home page always opens.

**Local preview:** `pnpm --filter @apps/recipes build:web`, then `npx wrangler dev` inside `apps/recipes`.

## API (`apps/recipes-api`)

**One-time setup** (done): a second Workers Builds project from the same repository. Name `recipes-api`, root directory `apps/recipes-api`, build command `cd ../.. && pnpm install --frozen-lockfile`, deploy command `pnpm run deploy`, watch paths `apps/recipes-api/*`, `packages/shared/*` and `pnpm-lock.yaml`, build variable `NODE_VERSION` = `22`.

- Its build has an API token of its own, not shared with the `recipes` build (`recipes-api` → Settings → Build → API token), with **Account → D1 → Edit** and **Workers R2 Storage → Edit**. Cloudflare leaves out the first one when it creates the token.
- Keep **Enable Preview Builds** off (Settings → Build → Branch control). With it on, code from any branch would run with that token before anyone reviews it.

A deploy applies the migrations, looks for the bucket, then changes the code, and last the cron. If the cron fails, the build is red but the new code is live.

**Local:** `npx wrangler d1 migrations apply recipes --local`, once per new migration, then `pnpm --filter @apps/recipes-api dev` and open `http://localhost:8787/health`. Its database and bucket are of your computer.

### Database (D1)

The API keeps sync spaces, codes, devices, connection tickets, links to Google accounts ([ADR 0024](decisions/0024-sync-code-and-google.md)) and the list of photos in one D1 database, `recipes`. Its tables are the SQL files in `apps/recipes-api/migrations/`.

**Merging applies new migrations** ([ADR 0027](decisions/0027-migrations-on-deploy.md)): the build of `main` runs `pnpm run deploy`, which applies the pending ones to the live database, then deploys. It refuses to run anywhere else. If a migration fails, the deploy stops and the old version stays live; earlier files stay applied, and the failed one, which left nothing behind, must be fixed because it blocks every later deploy.

- A PR with a migration says so at the top.
- **The previous version must keep reading and writing correctly with the new tables**, not only during the deploy: a rollback in the dashboard brings back old code, never old tables. Adding a table or a column with a default is usually fine. A unique index, a constraint or a trigger on an existing table is not, unless the live code already respects it; then use two PRs.
- Deleting or rewriting data needs the owner's explicit approval first.
- Never edit a migration that was applied: it won't run again. Add a new file.
- **To undo, add a new migration that corrects the old one.** Restoring is the last resort. D1 can go back to any minute of the last 7 days (free plan), but it also brings back removed devices and old codes, and drops devices and spaces added since then. Recipes are in Durable Objects, so it doesn't touch them. First revert the PR on `main` and let it deploy, or the same migration is applied again. Then `npx wrangler d1 time-travel restore recipes --timestamp=<time>`, and remove devices and replace codes again where needed. It prints a bookmark that [undoes the restore](https://developers.cloudflare.com/d1/reference/time-travel/). For photos, see [below](#photos-r2).

### Sync rooms (Durable Objects)

Each sync space has its own `SyncSpace` Durable Object, which keeps the space's recipes in its own SQLite storage and passes changes between devices ([ADR 0009](decisions/0009-tinybase-sync.md)). The deploy creates it, so there is nothing to set up. D1 only decides who may connect.

**Shared daily limit.** The free plan allows [100,000 written rows and 5 million read rows a day](https://developers.cloudflare.com/durable-objects/platform/pricing/) for all Durable Objects together, `DeviceCounter` included. When either runs out, none can start until 00:00 UTC, so CHEF, imports and sync all stop. To keep CHEF and imports working, all rooms together may write 60,000 at most (`SHARED_DAILY_ROWS`):

- Waking a room reads about 20 rows and writes none, a small edit writes one, saving a whole recipe about 13 (16 at most), a message with nothing new none, and the access check every 30 minutes one while a device is connected.
- A room reserves rows 50 at a time from the one row of the D1 table `sync_writes`, and keeps what it reserved while it sleeps. A connected space uses at least one reservation a day, so about 1,200 spaces can be active each day. Thirty that write all they may use it up.
- If D1 fails, a room goes on with what it has reserved, then closes whoever sends changes with 4005, and asks again after 10 seconds.

**Close codes.** A change over a limit is refused before it is applied, only its sender is disconnected, and the change stays on that device. What the app does after each code is in `apps/recipes/src/sync/policy.ts`.

| Code | Why |
| --- | --- |
| 4001 `revoked` | The device has no access any more |
| 4002 `daily_rows` | The space, or all together, wrote their rows of the day |
| 4003 `too_large` | The space or the record is too large |
| 4004 `too_many` | The device already has 10 connections, none of them lost |
| 4005 `unchecked` | The room couldn't check something, or got no answer in time |
| 4006 `message_too_large` | Over 2 million characters, about 250 full recipes, or 100,000 objects and arrays, or in TinyBase fragments |
| 4007 `invalid` | Something that TinyBase's own client never sends |
| 4008 `space_deleted` | The space is deleted, or surely will be |

- *4002 and 4003:* the room can't tell an old change from a new one before it applies it. So a device that has anything different to send is cut off each time it connects, perhaps before it gets the others' changes. It catches up the next day, or once what is too large is gone. Devices with nothing to send keep working.
- *4004:* the app never connects again by itself, as it would use up the day's tickets.
- *4005:* the app waits longer each time and sends smaller parts. A device slower than about 27 KB/s can't answer the room with 800,000 characters within the 30 seconds.
- *The 150 connections a day* that the app makes by itself (owner, 2026-12-26) are counted per device or browser, also each time it is shown again after a minute hidden. A network that drops every minute uses them up in about 3 hours; that is accepted, and the person can always ask for one more.

<a id="a-full-space"></a>**A full space.** Deleting and small edits still work, but deleting a recipe frees only about a fifth of its room: every deleted record leaves a mark, so that an older device can't bring it back. The ticks of every grocery list count too, and stay. So the limit is closer to recipes ever created than to recipes at one time.

The way out: disconnect a device that has the recipes, create a new space on it («Crear un código»), then disconnect every other device and join it with the new code. Each one takes along all its recipes and the photos that it has, and what the new space doesn't need is left out ([ADR 0032](decisions/0032-new-space-without-old-marks.md)). If live recipes are what fills it, delete some for good before. The old space stays in the cloud, unused, until someone deletes it from a device that is still in it.

**Pings.** A connected app sends `SYNC_PING.request` (`packages/shared/src/sync.ts`) every 30 seconds. Cloudflare answers for the room without waking it, and doesn't charge for it. When a device with 10 connections opens another, the room first closes those of that device that sent nothing for 2 minutes.

**Slow devices.** The room waits 30 seconds for each answer, and 3 minutes in total for each connection (`MAX_WAITED_MS`), then closes it with 4005. It can't sleep while it waits, and the free plan gives all Durable Objects together 13,000 GB-s of active time a day, about 28 hours of one room. While it waits it keeps what was already answered, 4 million characters at most for the whole room (`MAX_HELD`). So a hostile device can keep its room awake or make others wait, but not use up its memory.

**What the ticket says.** `POST /sync/ticket` also replies `serverTime`, for the app to check its clock; `spaceCreatedAt`, to know what a new space doesn't need; `codeIsCurrent`, if the app sent the code that it keeps; and `google` and `spaceMovedAt` ([below](#google-sign-in)). It costs a few read rows of D1.

**Removed devices** are disconnected right away. If that fails, the access check does it within 30 minutes. If the check fails too, it is repeated for up to about 100 seconds and then every connection of the space closes with 4005; devices that still have access connect again.

**Unreadable data.** If a stored bucket can't be read, the room logs it, keeps it under a negative ID in its `buckets` table and goes on. Devices send those records again.

**Deleting a space.** `DELETE /sync/space`, with the token of any of its devices, deletes everything that the cloud has of it (`space-deletion.ts`). The room does it in this order, and each step can be repeated:

1. It notes the deletion in its own storage, with an alarm for a minute later.
2. It closes every connection with 4008, saves nothing more and lets nobody in.
3. It deletes the space in D1, with its codes, devices, tickets, link to a Google account and unfinished sign-ins.
4. It deletes the space's [photos](#photos-r2), now that nobody can start another upload.
5. It deletes its whole storage, the note and the alarm included.

If it stops after the first step, the alarm goes on by itself, then every 30 minutes while D1 or R2 fails, and any device that still has its token can ask again. The reply is 204 once all is done, or 503 `not_finished`. A device that wasn't connected gets 401 `invalid_token` later, like a removed one. Restoring D1 to an earlier time brings back the rows of deleted spaces, but not their recipes: delete them again from a device, never by hand.

**Tests with the real room:** `apps/recipes-api/app-tests/` runs the app's own sync code against the real routes and room in Cloudflare's local runtime, without an account or a network. To run only these: `pnpm --filter @apps/recipes-api test app-tests`.

### Photos (R2)

The photos of the sync spaces ([ADR 0034](decisions/0034-photos-in-the-cloud.md)) are in the private bucket `recipes-photos`, under `<space>/<photo id>` and `<space>/<photo id>.thumb`. Only the Worker reaches it, through the binding `PHOTOS`. Keep its public address (`r2.dev`) off, and in Cloudflare → Manage account → Billing a budget alert of US$1: it only sends an email and stops nothing. A deploy creates a bucket that doesn't exist, so a typo in its name makes a second, empty one.

| Route | What it does |
| --- | --- |
| `PUT /photos/<id>?thumbnail=<bytes>` | Stores a photo. The body is the thumbnail, of that many bytes, and then the photo. 204 once both are stored, also if they already were: then nothing changes |
| `GET /photos/<id>` | The photo |
| `GET /photos/<id>/thumbnail` | Its thumbnail |

All need the device's token in `Authorization`, never in the address, and only reach the photos of its own space. The id is a UUID that the app makes for each photo, not the recipe's. **An id must always be the same picture.** The server doesn't check it: two uploads of one id at once with different pictures can leave the thumbnail of one with the photo of the other, and devices keep what they downloaded for good.

| Error | Meaning |
| --- | --- |
| 400 `invalid_photo_id`, `invalid_thumbnail` | The id is not a UUID, or the size of the thumbnail is missing or wrong |
| 401 `invalid_token` | The device is not in the space any more |
| 404 `photo_not_found` | It isn't there, or not yet. A 404 without `error` is an API from before this |
| 409 `busy` | A lost upload of that id is being deleted, or was smaller. Try again some hours later |
| 411 `length_required`, 413 `photo_too_large` | No `Content-Length`, or over 3 MB, or 500 KB for the thumbnail |
| 415 `not_a_photo` | One of the two doesn't start like a JPEG, or the body ended before |
| 429 `daily_limit`, 429 `shared_daily_limit` | The space, or everyone together, used up the day. Try again after 00:00 UTC |
| 503 `not_stored` | It could not be stored. Try the same again |
| 507 `space_photos_full`, 507 `photos_full` | No more fit in the space, or in the bucket. Recipes go on syncing |

**What R2 gives free each month** ([prices](https://developers.cloudflare.com/r2/pricing/)): 10 GB, a million writes or lists (class A) and 10 million reads (class B). Deleting and sending data out are free. Above that it charges, about US$0.02 per GB a month, and nothing in Cloudflare stops it, so the API stops by itself ([limits](#limits-and-what-happens-at-each)). At those limits a month has 310,000 class A at most, as each upload is two, and 0.8 million class B. There is no limit per device, as one that joins again is a new one. A photo counts as 200 KB at least. Fourteen spaces that fill up leave no room for the photos of anyone else; nothing that is stored is lost.

**How it counts:** in D1, with a row for each photo (`photos`) and one with the sums of each space and of everyone (`photo_usage`). An upload first reserves its bytes, in one transaction that checks every limit, so many at once can't pass one together. Each try counts as an upload, but the bytes of a photo count once. An upload costs 4 written rows and a refused one none; a download counts one time in 20, by chance, as 20. At the limits that is up to about 34,000 of the [100,000 rows a day](https://developers.cloudflare.com/d1/platform/pricing/) that D1 gives free, with what is deleted later. None are of Durable Objects, which recipes need.

**The cleanup** runs every 6 hours (`triggers` in `wrangler.jsonc`). It ends the uploads that stopped over an hour ago: if both files are in R2 it confirms them, and if not it deletes what there is (200 at most each time). It deletes the photos of spaces that no longer exist, some 8,000 at most each time, and corrects the sums, which after deleting a space are too high until then. It never lists the bucket, and never deletes a stored photo of a space that exists: only the space's room does.

**The cleanup doesn't trust a table of spaces that looks wrong.** If over 20 spaces with stored photos are gone, or as many as there are left or more, it keeps their photos and logs an error. A space deletes its own photos, so that never happens by itself. With very few spaces, the photos of one that is really gone also wait, and count in the sums, until there are more spaces than gone ones. Twenty or fewer spaces that someone deletes by mistake in D1 do lose their photos.

**Photos that nobody uses** are deleted by the space's room (`src/sync/room-photos.ts`), the only one that has the rows of the recipes. The exact rule is in the [spec](specs/recipes-v1.md) (S8.3). In short: the apps delete the row of a photo 37 days after it was replaced, or when its recipe is deleted for good, and the room deletes the photo as soon as it has saved that. One that never had a row goes after 30 days, if the space has more photos with a row than without. With any doubt it stays.

- *When it looks.* After a deletion, and at most every 20 hours for photos without a row, with the access check of every half hour. A look reads the space's rows in D1 (some 1,000 at most, or 3,000 tiny ones) and all of the room's data. So each room looks 100 times a day at most (`DAILY_LOOKS`). After that it deletes nothing until the next day, and nobody notices.
- *State `leaving`* in `photos`: the room is deleting it. If it stays for over an hour the room stopped, and the cleanup makes it `stored` again if both files are there.
- *If the room can't read one of its buckets,* it keeps all the photos of that space until a person repairs it or deletes the bucket that it set aside, under a negative ID. «Could not delete all the photos…» in the log, again and again for the same reason, is that.

**After restoring D1** to an earlier time, photos that were being uploaded at that moment are confirmed by the cleanup. Those uploaded since then can still be seen, but don't count, and nobody deletes them until they are uploaded again. The 2 GB of margin are for that. Those deleted since then count again until a device asks for one and gets 404, or its space is deleted.

**Served as pictures only:** always as `image/jpeg` with `nosniff` and a policy that runs nothing, whatever was uploaded. Browsers may keep them for good (`private`, `immutable`), as an id is always the same picture; errors are never kept.

**CPU:** only the thumbnail and the start of the photo go through our code, and the runtime moves the rest to R2, which stores all of it or nothing. Not measured on Cloudflare yet. An upload may take 10 minutes. On web each request with a token costs two of the [100,000 a day](https://developers.cloudflare.com/workers/platform/limits/) that all our Workers share, as the browser asks for permission first: at the limits, photos take 60,000 of them.

### Google sign-in

A second way into a space ([ADR 0024](decisions/0024-sync-code-and-google.md)). It is on since its three secrets were set, and off without them: [auth-setup.md](auth-setup.md). Google only says who the person is. After that the device has a token like any other, and the rest of sync is the same. People can use it on the web, also from a phone's browser, to enter, to create a space, to let an account into the device's space and to move to the account's. The phone app can't yet (S7.3).

| Route | What it does |
| --- | --- |
| `GET /sync/ways` | Says `{ "google": true }` once everything is set. The app shows its button only then |
| `GET /auth/start?to=web&challenge=…` | Sets a cookie for 10 minutes and goes to Google. The challenge is the SHA-256 of a token that the app makes for this once and keeps |
| `GET /auth/callback/google` | Google's answer. Goes back to `<site>/settings` with `#google=<grant>`, or with `#google-error=` and `cancelled`, `failed` or `daily_limit` |

The last two are opened in the browser, never with `fetch`, and reply 404 while Google is off. If the answer isn't of a sign-in that this browser started, a page says to go back to the app.

With a grant, the app calls these with `fetch`. The first three take `{ grant, verifier }`, where the verifier is the token that the app kept:

| Route | What it does | If it can't |
| --- | --- | --- |
| `POST /sync/google/enter` | Joins the account's space: 201 `{ token }`. A device that comes from another space sends its token there in `Authorization` | 404 `account_without_space`: never creates one unasked. 409 `already_here`: that token is of the same space |
| `POST /sync/google/create` | Makes a space for an account that has none: 201 `{ code, token }` | 409 `account_has_space` |
| `POST /sync/google/link` | Gives the account to this device's space: 204 | 409 `account_has_space`: it has another one, which the device may enter. 409 `space_has_account`: this space has another account. 401 `invalid_token` |
| `DELETE /sync/google/link` | Takes the account away from this device's space, whose devices stay: 204, also if there was none | 401 `invalid_token` |

A grant that is unknown, spent, expired or of another device gets 400 `invalid_grant`. Each of the three is one transaction of D1, which spends the grant only if it did what was asked. So after any 404 or 409 nothing has changed, and the app may ask the person and go on with the same grant.

If the answer is lost, signing in again solves it. `enter` gives the device a new token in place of the one that never arrived, also after `create`, whose code nobody saw: `POST /sync/code` makes another. After `link`, the next ticket says whether it was done. The token of the old space stays good all along.

**Moving to the account's space** is done by each device, and the old space is kept ([ADR 0024](decisions/0024-sync-code-and-google.md)). A device keeps its old token until its first sync there ends, so it can go back. Then it gives it up with `DELETE /sync/device?moved=1`, the server notes the time in the old space, and `POST /sync/ticket` tells it to the others as `spaceMovedAt`, so that the app can suggest the same. It doesn't if the old space has an account of its own, and stops once it gets one.

**Not losing the only way in:** `POST /sync/ticket` also says `google`, for the app to warn a person before it happens:

| `google` | Meaning | Replacing the code |
| --- | --- | --- |
| `none` | The space has no account | Nothing more |
| `this_device` | It has, and this device got in with that account or linked it | The account stays: its other devices are disconnected, but can come back with Google |
| `other_device` | It has, but this device got in with a code | The account goes too, or whoever was disconnected could come back with it. `POST /sync/code` replies `googleRemoved: true` |

A device that got in with Google doesn't know the code. If the account is taken away, it stays in until it leaves, and then can't come back without a code. So the app must warn before leaving with `none` and no code, and before taking the account away. The server can't tell who is on no device at that moment: they find an account without a space.

**The grant** is good once, for 10 minutes, and only together with the token that the app kept. So it is worth nothing to someone who only sees the address, and nobody can get another person into their own account by sending them a link. Each sign-in gives one at most, even if Google's answer is sent again. It doesn't protect from whoever starts the sign-in and also gets the answer, so that must be only our app. On the web it is. On phones any app may register `recipes://`, so signing in from them is off until S7.3 decides how.

**What is stored:** Google's number for the account (`sub`), in D1. No name, address, picture or token of Google, and no session: Better Auth runs without a database, and only `src/google/better-auth.ts` knows about it. An expired grant is deleted by the next sign-in of anyone.

**Limits and costs:** 50 starts a day per IP address (`GOOGLE_START_IP_LIMIT`), one written row of Durable Objects each. Only a person going to the page counts: other sites can't use the starts up with pictures or frames, except in very old browsers. Coming back from Google has no limit of its own, which we accept: it needs the cookie of a start. Entering and creating have the same bot check and daily limits as with a code, and count together with those. Linking has neither, as each link spends a grant. In D1 a sign-in writes 2 rows, creating 13, linking 4 or 5, and entering 6 to 8.

**CPU:** a request has 10 ms. The library would take 18 on the first sign-in, so it is loaded when the Worker starts, which has 1 s of its own; then a start takes 6 ms at first and 2 later, and the way back 7 and 3 (measured on a Mac; Cloudflare may be slower). If Cloudflare shows error 1102 there, replace the library: only `better-auth.ts` changes.

**The version of `better-auth` is exact**, not a range: the code depends on what it does when it is told that there is no such user, and on which cookies it leaves. Read its changes and run the tests before updating it.

## Logs of the API

`observability` in `apps/recipes-api/wrangler.jsonc` keeps what the code writes with `console`, for [7 days at most](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), in Cloudflare → `recipes-api` → Observability. It keeps no record of each request (`invocation_logs`), which would have its address, headers and IP, and it takes away what comes after `?` in any address that does get there (`redact_query_string`): Google's code and state, and the tickets of the sync connections. So never write an address, a header or an error that may quote one with `console`. To see how many requests fail, use Metrics, which has only counts.

| Line | What it means | What to do |
| --- | --- | --- |
| «Kept the photos of … spaces that are gone» | The table of spaces may be wrong, so the cleanup deleted nothing | Find out why they are gone ([why](#photos-r2)). With very few spaces it can be normal |
| «Kept … photos without a row» | A space has more photos without a row than with one | Find out why before deleting any |
| «Could not delete all the photos…» | R2 or D1 failed, or a room can't read a bucket of its data | Nothing if it stops by itself |
| «Bucket … is unreadable» or «too large to store» | A room can't read or save a part of its recipes. The devices have them | Delete nothing, and have the code looked at |
| «Room storage failed», «Could not reserve rows», «Could not check access» | Durable Objects or D1 failed, or used up their day | Compare with [the limits](#limits-and-what-happens-at-each) |
| «Could not delete a space» | It tries again every 30 minutes | Nothing if it stops by itself |
| «Google sign-in failed: …» | A start, an answer from Google or a grant failed | One now and then is normal. If all fail, see [auth-setup.md](auth-setup.md#7-check-it) |

## Tokens and secrets

Two separate things, never mixed:

**Infra token (build and deploy tools only).** A Cloudflare custom token limited to the `apps` account, with an expiry date (renew whenever needed). Permissions: Account → Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Account Settings Read; User → User Details Read, Memberships Read (`wrangler` needs these two to find the account). No DNS or Zone permissions while we use `*.workers.dev`. Stored as the environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Nothing in this repo uses it: Cloudflare's builds have tokens of their own. Never in the repo or in chat.

**CHEF at runtime (no Cloudflare token).**

- Workers AI (chat model and Whisper): the Worker uses the built-in `env.AI` binding declared in `wrangler.jsonc`. No token needed. A Workers AI Read token would only be needed if something outside Cloudflare called the AI directly, which our plan does not do.
- Claude Haiku: needs an Anthropic API key stored as a Worker secret (`wrangler secret put ANTHROPIC_API_KEY`). Set a monthly spend limit in the Anthropic console.
