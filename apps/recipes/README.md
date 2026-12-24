# Recipes

Spanish-language recipes, weekly menu and grocery list app. Rules: [CLAUDE.md](CLAUDE.md). Spec: [docs/specs/recipes-v1.md](../../docs/specs/recipes-v1.md).

## Run it

From the repository root:

```bash
pnpm install
pnpm --filter @apps/recipes start   # then press w for web, or scan the QR code with Expo Go
```

## Test with mock recipes

```bash
pnpm --filter @apps/recipes start:mock        # 100 recipes
pnpm --filter @apps/recipes start:mock:500
pnpm --filter @apps/recipes start:mock:1000
```

Adds made-up recipes (`src/dev/`) next to your own on the device or browser you open. Past 100 they are variants of the first 100. Switching size only adds or removes the difference. Edits and deletions of mocks survive a reload. Running the normal `start` and opening the app removes the mocks, along with their favorites and menu dishes; your own recipes stay.

- They never reach a production build: the code is loaded only inside `if (__DEV__)`. Keep every import of `src/dev/` inside such a block.
- Most photos come from picsum.photos, so they need a connection. One photo link is broken on purpose.
- Development mode is slower than the real app. To judge web performance, open the app once with `start:mock` on port 8081, stop it, then serve a production build on the same port. The saved mocks are still there:

  ```bash
  pnpm --filter @apps/recipes build:web
  pnpm --filter @apps/recipes exec expo serve dist --port 8081
  ```

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test
```

## Layout

- `src/app/` — screens (Expo Router; each file is a route).
- `src/components/ui/` — gluestack-ui components, added with `npx gluestack-ui add <name> --path src/components/ui`.
- `src/i18n/es.ts` — every user-facing string, in Spanish.
