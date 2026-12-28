# 0031. Deleted recipes can be recovered for 30 days

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** owner

## Context
Deleting a recipe is final, and with sync it reaches every device, also when someone else with the code does it. People must never lose their recipes (owner, 2026-12-27).

## Options considered
1. **30 days**, as most photo and notes apps do.
2. **90 days:** more time to notice, but deleted recipes take up space for longer.
3. **Until emptied by hand:** nothing goes by itself, but the space fills up sooner.

## Decision
Option 1. A deleted recipe is only marked with the date, which syncs like any other change. It leaves the lists, the menu and the grocery list, and shows in «Eliminadas recientemente», from where any device can recover it. After 30 days it is really deleted.

The same 30 days apply to a photo that loses against another one: when two devices have different photos for one recipe, the most recent one shows and the other can be recovered (task S8).

## Consequences
- The rule that a deletion wins over an edit ([0024](0024-sync-code-and-google.md)) stays for the real deletion. An edit made elsewhere to a recipe marked as deleted is kept, and is there if it is recovered.
- A device with a wrong clock must not delete for good too early: the task says how.
- Deleted recipes count towards the space's limit until the 30 days end.
