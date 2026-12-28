# 0030. A ZIP file for backups

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** owner

## Context
People must never lose their recipes (owner, 2026-12-27). A backup file (task D4) is a copy that depends on neither the cloud nor a sync code, and until photos sync it is the only copy of the photos. It must stay at US$0.

## Options considered
1. **ZIP:** the recipes as readable text (JSON) and the photos as normal pictures. Smaller, and can be opened without the app. Needs a small library (`fflate`, MIT).
2. **One JSON file:** the photos are encoded inside. No library, but about a third larger, heavy on memory with many photos, and the photos can't be opened outside the app.

Both need two official Expo modules on phones to share and pick the file: `expo-sharing` and `expo-document-picker` (MIT).

## Decision
Option 1, with `fflate`, `expo-sharing` and `expo-document-picker`.

- The file says which version of the format it is, and a newer app always reads the older ones.
- Restoring adds and updates, and never deletes a recipe that the device has.
- Restoring a recipe that was deleted brings it back for good, also after the next sync.
- There are limits on the size of the file, on what it unpacks to and on how many entries it has.
- Nothing is written before the whole file is checked and the person has seen a summary.

## Consequences
- Phones need a new build for the two modules.
- The file isn't encrypted: recipes aren't confidential. It never has the sync code or its token, so that restoring it on another device can't throw this one out of the space.
