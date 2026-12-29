# 0018. Icons: Font Awesome 6 Free through @expo/vector-icons

- **Date:** 2026-12-19
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
The Recipes app drew its icons with Ionicons (an icon font from `@expo/vector-icons`). It also carried gluestack's `src/components/ui/icon` module, about 2,500 lines of hand-written SVG paths that no screen used. The owner asked to stop shipping hand-built SVGs and to use Font Awesome Free icons instead. The icons must work on iOS, Android and web, take their color from theme tokens (root `CLAUDE.md` rule 10) and cost nothing.

## Options considered
1. **`FontAwesome6` from `@expo/vector-icons`.** The package is already installed and free (Font Awesome Free: icons under CC BY 4.0, fonts under SIL OFL). Icons are drawn from a font, not SVGs, so it adds no new dependency. Cons: the package has no TypeScript types for it (it is typed `any`), so the app needs its own typed wrapper. Free Font Awesome also has no outline ("regular") version of some icons, such as book, cart and gear.
2. **`@fortawesome/react-native-fontawesome`** with `@fortawesome/fontawesome-svg-core` and `@fortawesome/free-solid-svg-icons`. These are the official packages, free and fully typed. Cons: three new packages, and icons are drawn as SVGs through `react-native-svg`, which is what the owner wanted to move away from.

## Decision
Option 1. The owner chose "FontAwesome6 font (Recommended)": no new package, free, and a font rather than SVGs. The unused gluestack SVG icon module is deleted.

## Consequences
- All icons go through one typed component, `src/components/icon.tsx`. It lists the glyphs the app uses and which of them have an outline version. Adding an icon means adding its name there.
- Icons keep the `colorClassName="accent-<token>"` pattern, so they follow the light and dark themes.
- Tabs that have no outline glyph show which tab is active with the existing pill and label color, not a filled versus outline icon.
- `react-native-svg` stays installed, because `@gluestack-ui/core` still depends on it.
- Revisit if `@expo/vector-icons` drops Font Awesome 6 or ships a version 7.

## Amendment: smaller fonts on web (2026-12-28)
The web app downloads fonts with only the icons of `src/components/icon-names.ts`; phones keep the whole ones. After changing that list, run `uv run scripts/make-web-fonts.py` in `apps/recipes` and commit what it makes; a test fails if an icon is missing. The fonts of Font Awesome Free are under SIL OFL 1.1, which allows changed copies but reserves the name "Font Awesome", so ours are called "Recetas Icons" and keep the copyright notice and the licence.
