# 0019. Light/dark setting: Sistema, Claro or Oscuro

- **Date:** 2026-12-19
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
The Recipes app always followed the device's light or dark mode, and Ajustes had no way to change it. The owner asked for a light/dark setting in Ajustes. The choice must be saved (a new stored value, so it is a data-model choice). It must work offline and without an account, and it must not cause a flash of the wrong colors on web, where the page paints before the app's JavaScript runs.

## Options considered
1. **Three choices: Sistema, Claro, Oscuro**, default Sistema, saved as a `colorScheme` value. The app follows the device until the user picks a theme, and can go back to following it. This matches the guideline "follow the system setting by default" (`docs/ux-guidelines.md`). Free, no new package.
2. **A single "Modo oscuro" on/off switch**, like the meal switches. Simpler, but once it is touched, the app can never follow the device again.

## Decision
Option 1. The owner chose "Sistema/Claro/Oscuro (Recommended)".

How it works:
- The TinyBase store keeps the value `colorScheme` (`'system' | 'light' | 'dark'`, default `'system'`). It is read through `parseColorScheme` (`src/lib/color-scheme.ts`), so an unknown value follows the system.
- The root layout passes the choice to `GluestackUIProvider`, which switches the Uniwind theme. React Navigation's colors and the status bar follow.
- On web, when the user picks a theme in Ajustes, the app also copies it to `localStorage['recipes-color-scheme']`. The page script in `src/app/+html.tsx` reads that key with `readSavedColorScheme` before the app loads, so a reload paints the chosen colors from the first frame. It never reads TinyBase's own storage format, and a store that fails to load never overwrites the copy.

## Consequences
- Ajustes has an "Apariencia" card with three chips. Changing it re-themes the whole app at once.
- **Sync (proposed, owner to confirm):** treat appearance as a per-device setting. A phone in the dark and a laptop by day may want different themes. When sync lands (ADR 0009), leave `colorScheme` out of what is synced.
- The web copy in local storage is a second place the choice lives. If the two ever disagree, the store wins once the app loads.
