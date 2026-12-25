# Recipes

Spanish-language app to store recipes, plan a weekly menu (manually or with the CHEF agent), and get a grocery list. Personal use first; shared with other users later.

- **Platforms:** iOS, Android, web.
- **Frontend:** React Native with Expo ([0003](../../docs/decisions/0003-expo-frontend.md)).
- **Backend:** Cloudflare Workers + D1 + R2 ([0004](../../docs/decisions/0004-cloudflare-backend.md)).
- **Spec:** [docs/specs/recipes-v1.md](../../docs/specs/recipes-v1.md).

## App rules
- UI text is Spanish only (regional variant and units: see the spec's open decisions).
- Quantity scaling and grocery-list aggregation are pure functions with unit tests.
- Local-first: the app must work fully without an account. Never put a screen behind sign-in or sync; both exist only to keep devices in sync (docs/decisions/0024).
- Data lives in a TinyBase store with client-generated UUIDs (sample recipes have fixed IDs and never change once released: to change one, replace it with a new key); sync goes through Cloudflare Durable Objects ([0009](../../docs/decisions/0009-tinybase-sync.md)).
- UI components come from the gluestack CLI into `src/components/ui/`. They are our code once copied: after adding one, run `pnpm --filter @apps/recipes exec eslint src/components/ui --fix`, then remove needless casts and keep its props `Readonly`.
- Naming: folders, packages and identifiers use the English name `recipes` (`apps/recipes`, `@apps/recipes`). Users see the Spanish name "Recetas" (`app.json` name and `es.appName`).
