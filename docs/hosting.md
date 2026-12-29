# Web hosting (Recipes)

The web app is a static export served by a Cloudflare Worker (free plan). Cloudflare builds it from `main` with Workers Builds; see [ADR 0017](decisions/0017-web-hosting-cloudflare-workers-builds.md). Nothing secret is stored in this repo.

## One-time setup (owner, in the Cloudflare dashboard)

1. Workers & Pages → Create → Import a repository → install the Cloudflare GitHub app on `gasandov/apps` (only this repository).
2. Project name `recipes`. Root directory `apps/recipes`.
3. Build command: `cd ../.. && pnpm install --frozen-lockfile && cd apps/recipes && pnpm build:web`
4. Deploy command: `npx wrangler deploy`
5. Build watch paths: include `apps/recipes/*`, `pnpm-lock.yaml` (skips builds for docs-only changes).
6. Environment variable (build): `NODE_VERSION` = `22`.
7. Save and deploy. The URL looks like `https://recipes.<account>.workers.dev`.

## Checks after a deploy

- The home page loads and sample recipes appear.
- Open a recipe, then reload the page on `/recipes/<id>`: the app must open, not a 404.
- Light and dark mode, and a phone-width window.
- A file that doesn't exist, such as `/_expo/static/js/web/x.js`, answers 404 with `Cache-Control: no-store`, and a real one from that folder says `immutable`.

## What browsers keep

Pages are checked again on every visit. Files with a hash in their name (`/_expo/static/`, `/assets/`) are kept for a year: the rule is in `apps/recipes/public/_headers`. If such a file is missing, as when a page is older or newer than the deploy, `apps/recipes/site/worker.ts` answers 404. Without it, Cloudflare would send the page in its place and browsers would keep that for a year under the name of the file. `Vary: Sec-Fetch-Mode`, in the same rule, is for a person who types the address of a missing file: they do get the page, and the browser doesn't give it to the app later as the file.

The Worker runs only for addresses with no file of their own that aren't opened as a page. So visits from current browsers use no requests of the free plan, which the API shares. Browsers that don't send `Sec-Fetch-*` headers and link previews do use one for each deep link, such as `/recipes/<id>`, and get an error page (429) once the daily limit is used up. Accepted: they are few, and the home page always opens.

## Rollback

Workers & Pages → recipes → Deployments → pick a previous deployment → Rollback.

## Local preview

`pnpm --filter @apps/recipes build:web` then `npx wrangler dev` inside `apps/recipes`.

## CHEF API (`apps/recipes-api`)

A second Worker, `recipes-api`, serves the CHEF API (Hono, [ADR 0020](decisions/0020-chef-api-hono-and-folder.md)). `GET /health` answers `{"status":"ok","service":"recipes-api"}`.

One-time setup (owner): create a second Workers Builds project from the same repository. Name `recipes-api`, root directory `apps/recipes-api`, build command `cd ../.. && pnpm install --frozen-lockfile`, deploy command `pnpm run deploy`, watch paths `apps/recipes-api/*`, `packages/shared/*` and `pnpm-lock.yaml`, build variable `NODE_VERSION` = `22`.

Local: `pnpm --filter @apps/recipes-api dev`, then open `http://localhost:8787/health`.

### Database (D1)

The API keeps sync spaces, codes, devices and connection tickets ([ADR 0024](decisions/0024-sync-code-and-google.md)) in one D1 database, `recipes` (free plan). Its tables are the SQL files in `apps/recipes-api/migrations/`.

One-time setup (owner), from `apps/recipes-api`, **before** merging the PR that adds the database:

1. `npx wrangler login`, with the account that holds the `recipes-api` Worker.
2. `npx wrangler d1 create recipes`, then copy the `database_id` it prints into `wrangler.jsonc` (an ID is not a secret).
3. Give the `recipes-api` build its own API token, not shared with the `recipes` build: Cloudflare → `recipes-api` → Settings → Build → API token → Create new token. Then add **Account → D1 → Edit** to it in My Profile → API Tokens, as Cloudflare leaves it out.
4. In Settings → Build → Branch control, keep **Enable Preview Builds** off for `recipes-api`. With it on, code from any branch would run with that token before anyone reviews it.

**Merging applies new migrations** ([ADR 0027](decisions/0027-migrations-on-deploy.md)): the build of `main` runs `pnpm run deploy`, which applies the pending ones to the live database, then deploys. It refuses to run anywhere else. If a migration fails, the deploy stops and the old version stays live; earlier files stay applied, and the failed one, which left nothing behind, must be fixed because it blocks every later deploy.

- A PR with a migration says so at the top.
- **The previous version must keep reading and writing correctly with the new tables**, not only during the deploy: a rollback in the dashboard brings back old code, never old tables. Adding a table or a column with a default is usually fine. A unique index, a constraint or a trigger on an existing table is not, unless the live code already respects it; then use two PRs.
- Deleting or rewriting data needs the owner's explicit approval first.
- Never edit a migration that was applied: it won't run again. Add a new file.
- **To undo, add a new migration that corrects the old one.** Restoring is the last resort. D1 can go back to any minute of the last 7 days (free plan), but it also brings back removed devices and old codes, and drops devices and spaces added since then. Recipes are in Durable Objects, so it doesn't touch them. First revert the PR on `main` and let it deploy, or the same migration is applied again. Then `npx wrangler d1 time-travel restore recipes --timestamp=<time>`, and remove devices and replace codes again where needed.

Local: `npx wrangler d1 migrations apply recipes --local`, once per new migration, before `pnpm --filter @apps/recipes-api dev`.

### Sync rooms (Durable Objects)

Each sync space has its own `SyncSpace` Durable Object, which keeps the space's recipes in its own SQLite storage (free plan) and passes changes between devices ([ADR 0009](decisions/0009-tinybase-sync.md)). The deploy creates it, so there is nothing to set up. D1 only decides who may connect.

**Shared daily limit:** the free plan allows 100,000 written rows and 5 million read rows a day for all Durable Objects together, `DeviceCounter` included. When either runs out, Durable Objects can't start until 00:00 UTC, so CHEF, imports and sync all stop. Rooms are built to use little: waking one reads about 20 rows and writes none, a small edit writes one, saving a whole recipe about 13 (16 at most, plus one in every 50 to reserve them), a message with nothing new reads and writes none, and the access check every 30 minutes adds one while a device is connected. Usage: Cloudflare dashboard → Durable Objects.

To keep CHEF and imports working, all rooms together may write at most 60,000 rows a day (`SHARED_DAILY_ROWS`). A room reserves them 50 at a time from the one row of the D1 table `sync_writes`, so 50 rows cost one D1 write, and keeps what it reserved while it sleeps. A connected space uses at least one reservation a day, so about 1,200 spaces can be active each day, fewer if they stay connected. Thirty spaces that write all they may use it up, and then no space can save until 00:00 UTC. Alarms count too, one D1 write each, but are never refused. If D1 fails, a room goes on with what it has reserved and then closes whoever sends changes with 4005; it asks D1 again after 10 seconds.

**Limits** (constants in `apps/recipes-api/src/sync/`; what the owner approved is in [ADR 0024](decisions/0024-sync-code-and-google.md)). A change over a limit is refused before it is applied, only its sender is disconnected, and the change stays on that device.

| Limit                                | Value                                                               | Close code                                          |
| ------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------- |
| Rows a space may write per day (UTC) | 2,000: about 150 full recipes saved one by one                     | 4002 `daily_rows`                                   |
| Size of a space                      | about 900 full recipes (12 ingredients, 8 steps), 888 with a photo  | 4003 `too_large`                                    |
| Size of a record                     | about 120 KB of text                                                | 4003 `too_large`                                    |
| One message                          | 2 million characters, about 250 full recipes; no TinyBase fragments, at most 100,000 objects and arrays | 4006 `message_too_large`                            |
| Open connections per device          | 10, then lost ones close, or else the new one                       | 4004 `too_many`                                     |
| Rows all spaces may write per day (UTC) | 60,000 | 4002 `daily_rows` |
| Tickets per device per day (UTC)     | 200                                                                 | none: `POST /sync/ticket` replies 429 `daily_limit` |

The room can't tell an old change from a new one before it applies it, so after 4002 or 4003 a device that has anything different to send is cut off each time it connects, perhaps before it gets the others' changes. It loses nothing: it catches up the next day, or once the record that is too large is gone. Devices with nothing to send keep working.

**For the app:** after 4002, try again once or twice before waiting for the next day, because a device that was only behind gets in the second time. After 4004, never reconnect on its own, only when the person opens the app again or asks for it: it would use up the day's tickets. 4007 `invalid` means something TinyBase's own client never sends: a value it can't load again, or a message that starts in another way. After 4005, try again, but wait longer each time and send smaller parts: when the room asks for changes, a device slower than about 27 KB/s can't answer with 800,000 characters within the 30 seconds, so the same part would fail forever. A part that the device sends by itself has no such limit: one that took 78 s, at 10 KB/s, arrived.

What the app does after each code is in `apps/recipes/src/sync/policy.ts`. It connects by itself at most 150 times a day (UTC; approved by the owner on 2026-12-26) per device or browser, counting each time it opens, or is shown again after a minute hidden, which is when it disconnects. On Android, JavaScript timers stop in the background, so the socket may stay open until the system freezes the app; it connects again on return. The person can always ask for one more. A network that drops every minute or so uses them up in about 3 hours, as each good minute makes the wait short again; that is accepted.

It forgets lost connections once one works for a minute after a finished exchange. It forgets refusals (4002, 4005, 4006, 4007), and goes back to parts of the usual size, after half an hour of such good time since the last one, in one connection or several, or after a day.

If the room answers but never has the same as the device, as when both have another value with the same time, the app connects once more with nothing and downloads the whole space: at most once a day while it stays open, and once each time it opens. It writes no rows. If that doesn't help, it tries again after the usual waits, up to 30 minutes, without that download.

In a full space, deleting and small edits still work (large deletions in parts too, like uploads), but deleting a recipe frees only about a fifth of its room: every deleted record leaves a mark, so that an older device can't bring it back. The ticks of every grocery list count too, and stay. So the size limit is closer to recipes ever created than to recipes at one time, and deleting what was refused may not be enough to add recipes again.

**Way out of a full space**: disconnect a device that has the recipes, create a new space on it («Crear un código»), then disconnect every other device and join it with the new code. Each one keeps all its data and takes it along, and the app leaves out what the new space doesn't need: the lines, steps and dishes of recipes deleted before it existed, and old ticks ([ADR 0032](decisions/0032-new-space-without-old-marks.md)). If a removed device filled the space, first delete what doesn't belong. If live recipes and menus are what fills it, delete some for good before moving. The old space's data stays in its room, unused, and a device that wasn't moved goes on in it.

**Pings:** a connected app sends `SYNC_PING.request` (`packages/shared/src/sync.ts`) every 30 seconds. Cloudflare answers for the room without waking it, and [doesn't charge for it](https://developers.cloudflare.com/durable-objects/platform/pricing/): automatic replies add no active time, and replies the room sends are free. It also keeps [the time of the last one](https://developers.cloudflare.com/durable-objects/api/state/#getwebsocketautoresponsetimestamp) for each connection; the documentation gives no price for reading it, and the room only does so while it is already awake. Both texts are valid TinyBase messages that change nothing on either side.

**Lost connections:** phones and browsers often leave without closing. When a device already has 10 connections and opens another, the room first closes those of that same device that sent no ping or message for 2 minutes (4005 `unchecked`, so one that was alive after all connects again). Only if none was lost does the new one get 4004. A connection that never sent a ping counts from its last message, or from when it opened.

**Slow devices:** the room waits 30 seconds for each answer, instead of TinyBase's 1 second, which silently left out the offline changes of a slow phone. The room can't sleep while it waits, and the free plan gives all Durable Objects together 13,000 GB-s of active time a day, about 28 hours of one room. So a device that doesn't answer in those 30 seconds is closed with 4005, because its changes did not arrive and it must try again. (When the room wakes up it asks every connection for changes; nobody has to answer that.) Slower answers in time also add up: a connection may keep the room waiting for 3 minutes in total, then it closes with 4005 too (`MAX_WAITED_MS`). A phone that takes 1.3 seconds uses that up after some 140 answers and simply connects again. With its 200 daily tickets, a hostile device could still keep a room awake for 10 to 12 hours a day by always answering at the last moment. It could already do so all day by sending a message every second, which this doesn't change.

**Unfinished answers:** while the room waits, it keeps what the device already answered, even if the device leaves. All of a room's unfinished exchanges together may hold 4 million characters, some 17 MB (`MAX_HELD`); each object or array counts for 30 more, as tiny cells take more memory than text. Past that, the device that sends more is cut off: 4006 `message_too_large` if its own exchange is that large, 4005 if others take up the room, which lasts 30 seconds at most after they stop. So a hostile device can make others wait, but not use up the memory.

**Tests with the real room:** `apps/recipes-api/app-tests/` runs the app's own sync code against the real routes and room in Cloudflare's local runtime, without an account or a network, as part of `pnpm test`. It covers each close code except 4007. Only the bot check, the device's disk and the length of the app's pauses are fake. The case of the slow device lowers the room's 30 seconds (`REPLY_SECONDS`, only in `test-room.ts`). To run only these: `pnpm --filter @apps/recipes-api test app-tests`.

**Wrong clocks:** `POST /sync/ticket` also replies `serverTime` (ms), so the app can check its own clock before it connects.

**Age of the space:** `POST /sync/ticket` also replies `spaceCreatedAt` (ms), which tells the app what a new space doesn't need. It reads one more row in D1 for each ticket, or two if the space has a Google account (`google`, below), and writes none. An older app ignores it, and an older server doesn't send it: then the app uploads everything.

**Old codes:** the app sends the code that it keeps to `POST /sync/ticket`, in the body, and gets `codeIsCurrent` too. It says only whether the code is of the device's own space, and is left out if no valid code came, as from older apps. It costs one more read row in D1 for each ticket, and no written ones: 200 a day per device at most, out of the 5 million of the free plan. While a code is in doubt, each open tab spends one of the device's daily tickets on checking it.

**Removed devices** are disconnected right away (4001 `revoked`). If that fails, the access check does it within 30 minutes. If the check fails too, it is repeated for up to about 100 seconds and then every connection of the space closes (4005 `unchecked`); devices that still have access connect again.

**Unreadable data:** if a stored bucket can't be read, the room logs it, keeps it under a negative ID in its `buckets` table and goes on. Devices send those records again.

**Deleting a space:** `DELETE /sync/space`, with the token of any of its devices, deletes everything that the cloud has of it (`space-deletion.ts`). The room does it, in this order, and each step can be repeated:

1. It notes the deletion in its own storage, with an alarm for a minute later. Until then nothing has changed.
2. It closes every connection with 4008 `space_deleted`, which means that the space is deleted or surely will be, saves nothing more and lets nobody in, not even with a ticket that was still good.
3. It deletes the space in D1, and with it its codes, devices, tickets and link to a Google account, whose unfinished sign-ins go too.
4. It deletes the space's [photos](#photos-r2) in R2, now that nobody can start another upload. One that was already on its way finds that the space is gone and deletes itself, or else the cleanup does.
5. It deletes its whole storage at once, the note and the alarm included.

If it stops after the first step, the alarm goes on by itself, then every 30 minutes if D1 or R2 keeps failing (one written row each time), and any device that still has its token can ask again. If the alarm were ever lost, the next device that tries to connect plans it again. A late request can wake a deleted room, which then makes its empty tables again (about 12 KB, with no data) and keeps them: making them only at the first write would change the path that every room uses to load and save, for very little. The reply is 204 once all is done, or 503 `not_finished`. It costs at most 25 written rows of Durable Objects, once per space, which count in the shared limit but are never refused, and in D1 about one per space, code, device and ticket. It has no limit of its own, as each space is deleted once and creating them is limited. A device that wasn't connected gets 401 `invalid_token` for its next ticket, like a removed one: nothing is kept that could tell it more. Restoring D1 to an earlier time also brings back the deleted spaces' rows, but not their recipes: delete those rows again.

### Photos (R2)

The photos of the sync spaces ([ADR 0034](decisions/0034-photos-in-the-cloud.md), task S8 of the [spec](specs/recipes-v1.md)) are in the private R2 bucket `recipes-photos`, under `<space>/<photo id>` and `<space>/<photo id>.thumb`. Only the Worker reaches it, through the binding `PHOTOS`. The app uses it since S8.5.

One-time setup (owner): turn R2 on, which asks for a card, and `npx wrangler r2 bucket create recipes-photos`. Keep its public address (`r2.dev`) off. The build's API token needs **Workers R2 Storage → Edit**, which [Cloudflare puts in those that it creates](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). Also set a budget alert of US$1 in Cloudflare → Manage account → Billing: it only sends an email and stops nothing.

A deploy applies the migration, looks for the bucket, then changes the code, and last the cron. A bucket that doesn't exist is created, so a typo in its name makes a second, empty one. A token without R2 permission only gives a warning, and the deploy goes on. If the cron fails, the build is red but the new code is live. On your computer, `wrangler dev` and the tests use a bucket of their own.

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

**What R2 gives free each month** ([prices](https://developers.cloudflare.com/r2/pricing/)): 10 GB, a million writes or lists (class A) and 10 million reads (class B). Deleting and sending data out are free. Above that it charges (US$0.0185 per GB a month for new subscriptions, read on 2026-12-28), and nothing in Cloudflare stops it, so the API stops by itself (`src/photos/limits.ts`):

| Limit | Value |
| --- | --- |
| All photos | 8 GB: some 13,000 photos of 0.6 MB with their thumbnail (an estimate), or 130 people with 100 each |
| Photos of a space | 600 MB, some 1,000 |
| Uploads a day (UTC) | 300 per space and 5,000 for everyone: 310,000 class A a month at most, as each is two |
| Downloads a day (UTC) | 3,000 per space and 25,000 for everyone: 0.8 million class B a month at most |

There is no limit per device, as one that joins again is a new one. A photo counts as 200 KB at least, so that a space can't have a huge number of tiny ones. Fourteen spaces that fill up leave no room for the photos of anyone else; nothing that is stored is lost.

**How it counts:** in D1, with a row for each photo (`photos`) and one with the sums of each space and of everyone (`photo_usage`). An upload first reserves its bytes, in one transaction that checks every limit, so many at once can't pass one together. Each try counts as an upload, but the bytes of a photo count once. An upload costs 4 written rows of D1 and a refused one none. A download counts one time in 20, by chance, as 20, so it costs 0.1. At the limits, with what is deleted later, that is up to about 34,000 of the [100,000 rows a day](https://developers.cloudflare.com/d1/platform/pricing/) that D1 gives free. None are of Durable Objects, which recipes need.

**The cleanup** runs every 6 hours (`triggers` in `wrangler.jsonc`, a [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/); the free plan allows [5 per account](https://developers.cloudflare.com/workers/platform/limits/)). It ends the uploads that stopped over an hour ago: if both files are in R2 it confirms them, and if not it deletes what there is. It looks for 200 at most each time, which is up to 50,000 class B a month. It also deletes the photos of spaces that no longer exist, some 8,000 at most each time, and corrects the sums. It never deletes a stored photo of a space that exists: only the space's room does. With 13,000 photos it reads 40,000 rows, out of 5 million a day. After deleting a space the sum of everyone is too high until the next cleanup, which is the safe side. It never lists the bucket. To see that the sums are right, compare them with the size that the dashboard gives: `npx wrangler d1 execute recipes --remote --command "SELECT * FROM photo_usage WHERE owner = 'all'"`.

**Photos that nobody uses** are deleted by the space's room (`src/sync/room-photos.ts`), the only one that has the rows of the recipes. The exact rule, and what prevents it, is in the [spec](specs/recipes-v1.md) (S8.3). In short: a photo whose row is deleted goes as soon as the room has saved that; one that never had a row goes after 30 days, if the space has more photos with a row than without; and with any doubt it stays.

- *What it costs.* It asks D1 first, which in a space without photos is one query and nothing else. With photos, each look reads the space's rows in D1 (some 1,000 at most, or 3,000 tiny ones) and the room's 16 buckets, about 12 MB of text in a full space, and once more before each 100 photos that it deletes. A photo deleted costs 2 written rows of D1, and each group of up to 100 two more. The look for those without a row is at most every 20 hours for each space, and writes one row of Durable Objects, which counts in the shared limit, and one of D1. A look after a deletion writes two of each: the first says that something is left, in case the room stops, and the second that it is done. A room looks 100 times a day at most (`DAILY_LOOKS`), so one space can't make D1 read more than 300,000 rows a day that way, of the 5 million that all share. It plans no alarm of its own: it uses the access check of every half hour. Deleting is [free](https://developers.cloudflare.com/r2/pricing/) in R2, and it makes no class A nor class B operation, except for up to two class B for each photo when it stops halfway, in the cleanup.
- *State `leaving`* in `photos`: the room is deleting it. If it stays for over an hour the room stopped, and the cleanup makes it `stored` again if both files are there. An API from before S8.3 does the same, so going back to it is safe: it only stops deleting.
- *If the room can't read one of its buckets,* it keeps all the photos of that space until a person repairs it or deletes the bucket that it set aside, under a negative ID. «Could not delete all the photos…» in the log, again and again for the same reason, is that.
- *«Kept … photos without a row»* in the log: as many photos without a row as with one, or more. Find out why the rows are missing before deleting any. A small space where uploads were left halfway can also give it, and they only take up room.

**R2 has no way back**, so the cleanup doesn't trust a table of spaces that looks wrong. If over 20 spaces with stored photos are gone, or as many as there are left or more, it keeps their photos and logs an error («Kept…»). A space deletes its own photos, so that never happens by itself. If it does, find out why the spaces are gone. With very few spaces, the photos of one that is really gone also wait, with that error each time, until there are more spaces than gone ones; they count in the sums meanwhile. Otherwise, twenty or fewer spaces that someone deletes by mistake in D1 do lose their photos within 6 hours, so never delete a row of `sync_spaces` by hand. Nobody can use this to stop the cleanup: only stored photos count, and an upload can't be confirmed once its space is gone.

**To stop photos at once**, without a deploy, from `apps/recipes-api`. Nobody can upload or download any (429 `shared_daily_limit`); recipes go on syncing, and spaces can still be deleted. Each app keeps its photos and tries again the next day (UTC), or when it is opened again:

```sh
npx wrangler d1 execute recipes --remote --command "INSERT INTO photo_usage VALUES ('all', 0, '9999-12-31', 5000, 25000) ON CONFLICT (owner) DO UPDATE SET day = excluded.day, uploads = excluded.uploads, downloads = excluded.downloads"
```

To stop only uploads, put 0 instead of 25000 there: up to 25,000 downloads are still allowed, in all, until uploads are allowed again.

To allow them again:

```sh
npx wrangler d1 execute recipes --remote --command "UPDATE photo_usage SET day = '', uploads = 0, downloads = 0 WHERE owner = 'all'"
```

The two numbers are `DAILY_UPLOADS.all` and `DAILY_DOWNLOADS.all`: if they change, change them here.

**After restoring D1** to an earlier time, photos that were being uploaded at that moment are confirmed by the cleanup. Those uploaded since then can still be seen, but don't count, and nobody deletes them until they are uploaded again. The 2 GB of margin are for that. Those deleted since then count again until a device asks for one and gets 404, or its space is deleted.

**Served as pictures only:** always as `image/jpeg` with `nosniff` and a policy that runs nothing, whatever was uploaded. Browsers may keep them for good (`private`, `immutable`), as an id is always the same picture; errors are never kept.

**CPU:** only the thumbnail and the start of the photo go through our code. The runtime moves the rest from the request to R2, which stores all of it or nothing: [`FixedLengthStream`](https://developers.cloudflare.com/workers/runtime-apis/streams/transformstream/) fails if a byte is missing. Not measured on Cloudflare yet. An upload may take 10 minutes. On web each request with a token costs two of the [100,000 a day](https://developers.cloudflare.com/workers/platform/limits/) that all our Workers share, as the browser asks for permission first: at the limits, photos take 60,000 of them.

### Google sign-in

A second way into a space ([ADR 0024](decisions/0024-sync-code-and-google.md)). It is off until the owner sets its three secrets: [auth-setup.md](auth-setup.md). Google only says who the person is. After that the device has a token like any other, and the rest of sync is the same. The web version can use it to enter, to create a space, to let an account into the device's space and to move to the account's. Phones can't yet (S7.3).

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

**Limits and costs:** 50 starts a day per IP address (`GOOGLE_START_IP_LIMIT`). Each one writes one row of Durable Objects, and none once the limit is reached. Only a person going to the page counts: other sites can't use the starts up with pictures or frames, except in browsers too old to say so. Coming back from Google has no limit of its own, which we accept: it needs the cookie of a start, good for 10 minutes, and repeating it costs a call to Google and its CPU, but gives no second grant. Coming back from Google writes two rows in D1, plus those of the expired grants that it deletes. `/sync/ways` reads nothing. Entering and creating have the same bot check and daily limits as with a code, and count together with those. Linking has neither, as each link spends a grant, and a refused one writes nothing. In D1, creating writes 13 rows, linking 4, or 5 if the space had the mark of a move, and entering 6: one more if it marks the old space, and one more if it replaces an entry of the same device.

**CPU** (on a Mac; Cloudflare may be slower): the library is loaded when the Worker starts, which has 1 s of CPU, because a request has 10 ms and the first sign-in would take 18 ms otherwise. Nothing waits for it, so if it failed or never ended the rest of the API would work. With it loaded, the first start takes 6 ms and the first way back 7 ms; later ones, 2 and 3 (the whole local process, D1 included). If Cloudflare shows error 1102 there, replace the library: only `better-auth.ts` changes.

**Each start of the Worker** takes about 14 ms more of CPU even with Google off, only to read a larger file (570 KB compressed instead of 338), and 28 ms with it on: 21, 35 and 49 ms in the profile of `wrangler check startup`, medians of 7.

**The version of `better-auth` is exact**, not a range: the code depends on what it does when it is told that there is no such user, and on which cookies it leaves. Read its changes and run the tests before updating it.

## Logs of the API

`observability` in `apps/recipes-api/wrangler.jsonc` keeps what the code writes with `console`, for some days, in Cloudflare → `recipes-api` → Observability. It keeps no record of each request (`invocation_logs`), which would have its address, headers and IP, and it takes away what comes after `?` in any address that does get there (`redact_query_string`): Google's code and state, and the tickets of the sync connections. So never write an address, a header or an error that may quote one with `console`. To see how many requests fail, use Metrics, which has only counts.

## Tokens and secrets

Two separate things, never mixed:

**Infra token (build and deploy tools only).** A Cloudflare custom token limited to the `apps` account, with an expiry date (renew whenever needed). Permissions: Account → Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Account Settings Read; User → User Details Read, Memberships Read (`wrangler` needs these two to find the account). No DNS or Zone permissions while we use `*.workers.dev`. Stored as the environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Never in the repo or in chat.

**CHEF at runtime (no Cloudflare token).**

- Workers AI (chat model and Whisper): the Worker uses the built-in `env.AI` binding declared in `wrangler.jsonc`. No token needed. A Workers AI Read token would only be needed if something outside Cloudflare called the AI directly, which our plan does not do.
- Claude Haiku: needs an Anthropic API key stored as a Worker secret (`wrangler secret put ANTHROPIC_API_KEY`). Set a monthly spend limit in the Anthropic console.
