# 0033. Chats stay on each device

- **Date:** 2026-12-28
- **Status:** Accepted
- **Decided by:** owner

## Context
People can ask CHEF about a saved recipe, and each recipe keeps its conversation on the device. The owner first wanted the history on every synced device (2026-12-20), and chose the latest 50 messages of each recipe's chat. Measured before building it: a full chat of 50 messages takes as much of the sync space as about 3 full recipes, and 100 of them the place of about 300. So chats needed a limit of their own.

## Options considered
1. **The latest 750 messages in total**, with room of their own, so that the 900 recipes of a space stay. The room's memory use grows a little, which can't be measured on Cloudflare beforehand.
2. **The latest 1,500 in total:** more history, but the room could reach about 115 of its 128 MB, and if it runs out recipes may stop syncing too.
3. **Don't sync chats.**

## Decision
Option 3. All the sync space is for recipes and what goes with them.

## Consequences
- Changing or losing a device loses its chats. The app says so where it explains what syncs.
- The backup file has no chats either ([0030](0030-backup-file.md)).
- If this comes back: trimming by deleting leaves marks for ever, so write new messages over old rows, with the same time on all their cells.
