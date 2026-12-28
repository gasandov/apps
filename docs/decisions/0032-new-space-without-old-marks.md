# 0032. A new space starts without the rows of deleted recipes, nor old ticks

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

- a line, step, dish or favorite that was deleted together with its recipe. The deleted recipe itself always goes;
- a tick of the list made from the menu, of a week that started more than 8 weeks before the space was created. What someone typed by hand always goes.

A deleted row doesn't say whose it was. One that went with its recipe has the time of that deletion in every cell, because deleting for good writes it there ([0031](0031-recently-deleted.md)), and that is how it is told apart. Any other deleted row goes, such as a step that an edit took away, a dish taken off the menu, or one that someone edited after its recipe was marked. So does all that is of a sample recipe.

The first version, never released, kept every old deletion out, the recipes too. A review found that it lost data with no notice (2026-12-28). The other devices didn't know what was deleted, so they could restore it from a backup with the same id, go on using it, or write new steps in the rows of old ones. All of that was deleted when a device that knew connected.

The rule is in `apps/recipes/src/store/held-back.ts`. It deletes nothing: the row stays on the device. If another device brings the row, the relay has it, and then the deletion goes up as always.

The server says when the space was created with each ticket. Without that date, or with one that can't be, everything goes up as before.

## Consequences
- The way out of a full space is what the card already has: disconnect, create a code, and join with it on the other devices. Each one keeps its recipes, photos and unsent changes, and the app may close at any moment.
- It frees nothing if live recipes and menus alone fill the space. Then there is no way out but fewer recipes.
- Every device that joins learns of each deleted recipe, and deletes its lines, steps, dishes and favorite by itself, also those added while it was offline. The deletion still wins whole ([0024](0024-sync-code-and-google.md)).
- A deleted recipe can come back only if no device that knew of the deletion has joined the new space yet, as in any space. It goes again when one does.
- A deleted recipe leaves its own row in the new space, about 4 of the 54 KB that a long one takes. In the test of a full space, 430 of them add 1.7 MB to the 35.7 MB of the rest.
- Old lists show unticked on a device that joins later. If two devices have different values for the same old tick, each keeps its own, until someone changes it.
- **More to download each time the app opens**, on a device that has rows that stay out but are in the space: about 5 KB for each long recipe (94 KB for 20, 1.9 MB for 400). These are the recipes marked as deleted before the move whose 30 days ended after it, and those that a device that didn't know of the deletion took there first. What is deleted after the move isn't one of them, so it doesn't grow with the years. To avoid it, the device would have to remember what the space has.
- Deleted samples go with all of theirs, because every new device brings the samples, and only on its first sync can it tell which ones were in use there.
- It works for a first space too: the lines of what was deleted before creating it are never uploaded.
- An app from before this would take everything to the new space, so it was built before there were users.
