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
The owner chose **option 2** on 2026-12-24. The lists and the copy are in `apps/recipes/src/store/synced-data.ts`.

- **Lists say what syncs.** Each table, each setting and each cell of a recipe is marked as syncing or not. A new one doesn't compile until someone chooses.
- **The copy goes both ways and keeps the original time stamps.** It copies only what differs, so running it again changes nothing.
- **`photoUri` never crosses**, in either direction.
- **A recipe deleted on another device also loses its `photoUri` here**, with the time of the deletion. Otherwise the leftover link could bring the recipe back, empty, the next time the app opens.
- **Mock recipes are skipped** by the start of their IDs (`mock-`), deleted ones included.
- **Values without a time stamp are skipped.** They are defaults, and each device has its own.
- **What the lists don't know is ignored** on the device, such as a table from a newer version of the app. The relay keeps it, so that it still matches the server.

The owner also decided that **sync ships (S5) before photos do (S8)**. Until then, a recipe with a photo on one device shows none on the others, and the sync screen says that photos stay on each device for now. The other option was to release both together, later.

## Consequences
- Nothing changes in what is saved, and nothing is lost. Without sync there is no relay and no cost.
- With 1,000 recipes, in Node on a Mac, the first copy takes about 0.4 to 0.5 seconds and a later edit about 4 ms. Phones are not measured yet: S4 does it before S5 ships.
- The relay is rebuilt from the saved store each time the app opens, so changes made offline are never only in the relay.
- Changes dated more than 5 minutes ahead don't enter the relay, just as the server ignores them. They stay on the device.
- Deleting a recipe on one device while another edits it, or changes its photo, still ends badly. So does deleting a dish, a grocery line, a step or an ingredient that another device edits. S4 owns these conflicts.
