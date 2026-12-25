# 0010. App tooling for Expo apps

- **Date:** 2026-12-18
- **Status:** Accepted; amended on 2026-12-24 (base UI components stay generic, see the end)
- **Decided by:** owner

## Context
Before scaffolding the Recipes app (and future Expo apps in this monorepo), the owner chose the supporting tools. All are free and open source.

## Options considered
For UI, gluestack-ui v5, React Native Paper, Tamagui v2 and React Native Reusables were compared; gluestack-ui and Tamagui in depth. For the rest, Expo's standard choices were proposed.

## Decision
- **Workspaces:** pnpm workspaces.
- **Navigation:** Expo Router.
- **UI components:** gluestack-ui v5 (components copied into the repo via its CLI), styled with **Uniwind** (stable; NativeWind 5 was still a release candidate).
- **Animations:** Reanimated.
- **Tests:** Jest with `jest-expo`.
- **Lint and format:** ESLint (Expo config) + Prettier.
- **Spanish strings:** one typed module per app (`src/i18n/es.ts`), no translation library.

## Consequences
Tailwind-style classes are the styling language across apps. gluestack components live in our code, so upgrades are re-copies through its CLI. Revisit NativeWind if Uniwind support in gluestack lags.

## Amendment: base UI components stay generic (owner, 2026-12-24)
This monorepo will hold many apps, so the gluestack components in `components/ui` stay as they came, or as generic as possible. Each app adds its look from outside: theme tokens, classes and thin components on top (in Recetas, `src/components/fields/`).

Options for sharing them:
1. **Move them to `packages/ui` now:** ready for the next app, but with only one app nothing shows yet what must be shared.
2. **Move them when the second app starts:** no work until it is needed.

The owner chose option 2. The small edits already in them, mainly in the button, get cleaned up in that move.
