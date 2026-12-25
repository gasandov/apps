# 0025. Web recipes in IndexedDB

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** owner

## Context
On web, the TinyBase store ([0009](0009-tinybase-sync.md)) is saved as one entry in localStorage, which holds about 5 MB. Photos are already in IndexedDB ([0013](0013-recipe-photos.md)). Three problems came up in a review of the code:

- When a save fails, or saved data can't be read, the error only goes to the console. The user isn't told, and later changes are lost on reload.
- Each tab saves its whole store without reading what other tabs saved, so two open tabs can overwrite each other.
- Optional sync ([0024](0024-sync-code-and-google.md)) needs saves it can trust, and it needs the store's merge history. Without that history, deleted recipes could come back.

The app has no users besides the owner yet, so what is already saved can be handled simply.

## Options considered
1. **Move to IndexedDB.** US$0. Holds far more than localStorage; the limit depends on the browser and the free disk space. Needs a small persister of our own and a one-time migration.
2. **Stay on localStorage.** US$0 and no migration. Keeps the limit of about 5 MB, and the problems with failed saves and several tabs would still need fixing.

## Decision
The owner chose **IndexedDB** on 2026-12-24. Phones keep expo-sqlite.

- **Persister:** a small custom TinyBase persister (`createCustomPersister`), with no new library. It saves the `MergeableStore` with its full merge history, deletions included. TinyBase's ready-made IndexedDB persister doesn't fit: it reports a first launch as an error, just like unreadable data, and it notices other tabs by re-reading the whole store on a timer (every second by default).
- **Several tabs:** tabs merge each other's changes instead of overwriting them. A tab that missed changes, for example while asleep, merges the saved copy before it writes.
- **Failures are always shown:** the user is told when a save fails or when saved data can't be read. Unreadable data is never overwritten.
- **No migration:** the first version moved the old localStorage entry to IndexedDB. The owner had that code removed on 2026-12-24, as the app had no users. An old entry left in a browser is neither read nor deleted.
- **Honest text:** each device keeps a full copy of the recipes, even with sync. The app never says that signing up or syncing removes the browser limit.

Only the recipe store is in IndexedDB. Small device settings, such as the saved color scheme ([0019](0019-color-scheme-setting.md)), stay in localStorage.

## Consequences
- Many more recipes fit on web, and sync gets a store it can rely on.
- We own and test the persister and the tab merging.
- There is still a browser limit, and clearing browser data still deletes the recipes. The app must say so and warn when space is running out.
- IndexedDB can't finish a save while a page closes. Whatever isn't saved by then goes to localStorage, usually a few hundred bytes, and the next save merges it in and deletes it. On a very slow device with many recipes, an edit made right before the tab closes can still be lost: the browser may end the page before it can write anything.
- Each change still rewrites the whole store. Measure again if people keep far more than 1,000 recipes.
- The work is in tasks D1 to D3 of the [spec](../specs/recipes-v1.md).
