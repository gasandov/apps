# 0032. A new space starts without old deletions and ticks

- **Date:** 2026-12-28
- **Status:** Accepted
- **Decided by:** the main Claude session, not asked to the owner one by one. The owner's rule (2026-12-27): people never lose recipes, recipes load on any device, simple and at US$0.

## Context
A sync space has a size limit. Deleting a recipe for good leaves over 80% of its weight as marks, and each ticked line of the grocery list stays forever. In a simulated household with 300 recipes, which plans 7 to 14 dishes a week and ticks its whole list, the space is full after 3 or 4 years, and more than half of it is ticks. A new space didn't help: each device took the same there.

## Options considered
All are US$0.

1. **Empty the devices.** One moves its visible recipes, and the others join with an empty store after a backup. Nobody can tell whether the backup was really saved, so photos and changes that were never uploaded could be lost. Most of the space would be full again: old ticks would go too.
2. **Write the recipes again with new ids.** The other devices bring the old ones, so everything is there twice.
3. **The room drops old marks by itself.** A device that was offline brings the deleted recipes back, unless something of each mark stays. Then the next device that knows the deletion sends all of it again. It needs changes on both sides and does nothing about ticks.
4. **Leave out of a new space what it never needed.** Each device joins it with all its data.

## Decision
Option 4. When a device copies to the relay ([0028](0028-sync-through-a-relay-store.md)), a row stays out only if the relay has nothing for it, nothing in it changed since the space was created, and it is one of these:

- a row that was deleted, unless it is of a sample recipe;
- a tick of the list made from the menu, of a week that started more than 8 weeks before the space was created. What someone typed by hand always goes.

The rule is in `apps/recipes/src/store/held-back.ts`. It deletes nothing: the row stays on the device. If another device brings the row, the relay has it, and then the deletion goes up as always.

The server says when the space was created with each ticket. Without that date, or with one that can't be, everything goes up as before.

## Consequences
- The way out of a full space is what the card already has: disconnect, create a code, and join with it on the other devices. Each one keeps its recipes, photos and unsent changes, and the app may close at any moment.
- It frees nothing if live recipes and menus alone fill the space. Then there is no way out but fewer recipes.
- A recipe deleted before the space was created can come back from a device that never knew of it. It goes again as soon as one that knows it connects. If none of those is in the new space, it stays until someone deletes it again.
- Old lists show unticked on a device that joins later.
- Deleted samples always go, because every new device brings the samples, and only on its first sync can it tell which ones were in use there ([0024](0024-sync-code-and-google.md)).
- It works for a first space too: what was deleted before creating it is never uploaded.
- An app from before this would take everything to the new space, so it was built before there were users.
