# 0028. Sync through a relay store

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** owner

## Context
Some data must stay on each device: photo links, chats, the theme and mock recipes ([0024](0024-sync-code-and-google.md)). It is all in the same TinyBase store as the recipes, and TinyBase syncs whole stores. Two devices compare one hash of everything they hold, so hiding data on the way out, or refusing it on the server, leaves the hashes different and the devices never settle.

## Options considered
All are US$0.

1. **A second saved store for device data.** Clean for sync, but it means two databases that can fail separately, and the largest change to the code. The photo links, chats and theme saved so far would be lost, or need code to move them.
2. **A relay in memory.** The saved store stays as it is. A second store, never saved, holds only what syncs and is the one that connects. Needs a copy between the two, and memory for the synced data twice while sync is on.
3. **A wrapper that hides data from the synchronizer.** Little extra memory, but it depends on private parts of TinyBase that any update can change.

## Decision
The owner chose **option 2** on 2026-12-24. The lists are in `apps/recipes/src/store/synced-data.ts`, the copy in `relay-copy.ts` and the relay in `relay.ts`.

- **Lists say what syncs.** Each table, each setting and each cell of a recipe is marked as syncing or not. A new one doesn't compile until someone chooses.
- **The copy goes both ways and keeps the original time stamps.** It copies only what is newer, so running it again changes nothing. One exception: a sample deleted before the first sync comes back, each value with a time just after its own deletion (`first-sync.ts`, [0024](0024-sync-code-and-google.md)). Its cells that never sync, such as `photoUri`, come back empty: TinyBase can't load a row where only some cells are deleted. As one device can bring a sample back while another deletes it, the deletion rule also takes a sample's row for deleted if any of its cells was deleted after the marker.
- **Large uploads go in parts** (`upload-parts.ts`), cut by the size of the message. A recipe goes with its rows; one larger than a part is cut between rows and shows on other devices once it is complete.
- **Nothing is uploaded before the first download ends.** The relay of a first sync refuses it until its hashes have been the server's, and the samples it brought back are saved on the device.
- **`photoUri` never crosses**, in either direction.
- **Deletions are finished by one rule, not by the copy** (`deletion-rule.ts`, changed on 2026-12-25). Each table has a cell that edits never rewrite. If it was deleted, so was the row, and the rest of its cells are deleted too, those of a newer version of the app included. The rows of a deleted recipe go with it. The rule already runs on the saved store after loading and after merging tabs; the sync client must also run it on the relay, and on the saved store after each copy. That is how a recipe deleted on another device loses its `photoUri` here: the relay can't say it, as it knows nothing of photos.
- **One scheduler per connection does the exchanges** (`apps/recipes/src/sync/`, added on 2026-12-25). Tabs share nothing but the saved data, so each may connect, or close, without the others.
- **The relay outlives a connection** (`connection.ts`, added on 2026-12-25). While the app is open, a new connection uses the same relay, so nothing is downloaded twice. It is made again only if it holds something that the room refused, or if the two never get to be equal, as when one value has the same time and another text in each (2026-12-28): then it starts empty, downloads, and sends what is missing in parts.
- **The code that connects is loaded only when there is access** (`sync-switch.ts`, added on 2026-12-26). Without it nothing connects, asks for a ticket or counts an attempt. On web it is a file of its own of 45 KB (18 KB compressed) that people who don't sync never download. On phones it adds 0.18 MB to the app (3%), and runs only when sync is on.
- **What a new space doesn't need stays out** (`held-back.ts`, added on 2026-12-28): the lines, steps, dishes and favorites of recipes deleted before the space was created, and old ticks. The deleted recipes themselves go ([0032](0032-new-space-without-old-marks.md)).
- **Mock recipes are skipped** by the start of their IDs (`mock-`), deleted ones included.
- **Values without a time stamp are skipped.** They are defaults, and each device has its own.
- **What the lists don't know is ignored** on the device, such as a table from a newer version of the app. The relay keeps it, so that it still matches the server.

The owner also decided that **sync ships (S5) before photos do (S8)**. Until then, a recipe with a photo on one device shows none on the others, and the sync screen says that photos stay on each device for now. The other option was to release both together, later.

## Consequences
- Nothing changes in what is saved, and nothing is lost. Without sync there is no relay and no cost.
- With 1,000 recipes, in Node on a Mac, the first copy takes about 0.4 to 0.5 seconds and a whole exchange after a later edit about 25 ms, as rows that differ only in what never syncs are not read again. Phones are not measured yet: S4 does it before S5 ships.
- The relay is rebuilt from the saved store each time the app opens, and gets later changes from it, so changes made offline are never only in the relay.
- The copy leaves out changes dated more than 5 minutes ahead, in both directions, and says when their time comes. They stay where they are until then. A row that the other side doesn't have yet waits whole, and a new recipe waits for all its rows, so that nobody sees one without its title. TinyBase would skip them too, but its hash would change on every copy and the exchange would never end. An edit of something with such a time gets one just after it, or it would lose to what it replaces, so it waits too; everything else that is edited syncs at once. For the same reason, the relay itself takes whatever the server sends: the room has already checked it against its own clock.
- A device that deleted a sample while offline, before another one deleted it and brought it back on its first sync, sees it come back too. If a third one edited it meanwhile, it ends deleted on all of them.
- Deleting something on one device while another edits it ends with it deleted, whichever came last ([0024](0024-sync-code-and-google.md)). «Limpiar marcados» deletes nothing, so a grocery tick made meanwhile is never lost to it.
