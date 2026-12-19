# 0016. Dishes over several days and eating-out meals

- **Date:** 2026-12-19
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
The owner plans on Friday or Saturday, shops on Sunday, cooks one dish for Monday to Wednesday, another for Thursday to Saturday, and sometimes eats out on Sunday. The weekly menu ([spec](../specs/recipes-v1.md)) held one dish per day, so this needed a model for dishes that last several days and for days without cooking.

## Options considered
1. **Cook once, eat over several days:** one menu item with `days` (1 to 7, never past Sunday). It shows on each day, as "Sobras" after the first. Groceries buy servings × days once.
2. **Repeat the dish on chosen days:** one copy per day, each edited apart; groceries add every copy. Doesn't say which days are leftovers.
3. **Eating out per meal** (`mealsOut` rows, one per meal of a day) or **whole day off** (one mark per day, simpler but can't eat out at lunch and cook dinner).

## Decision
The owner chose "Cook once, eat over several days" and "Per meal: «Comemos fuera»", both on 2026-12-19. No new libraries or costs.

## Consequences
- `menuItems.days` (default 1, so saved dishes stay one day) and the new `mealsOut` table (row id from week, day and meal, so a meal is marked once and devices merge).
- The grocery list counts servings × the days not marked «Comemos fuera», so it stays right if a dish and a mark meet through sync.
- Planning a dish on a marked meal clears the mark. The mark can only be set on a meal that shows no dishes.
- Sync (decision 0009) will need `days` and `mealsOut` in the shared schema.
