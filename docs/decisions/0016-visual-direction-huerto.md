# 0016. Visual direction: Huerto

- **Date:** 2026-12-19
- **Status:** Accepted
- **Decided by:** gasandov (owner)

## Context
After milestone 1 tasks 1–9 the app worked but looked plain: gluestack's default neutral gray and black theme, small text buttons and few visual cues. The owner asked for a design pass before web hosting (task 10 at the time). Mockups of the six main screens in three directions were shared as a design canvas ([Recetas: visual directions](https://claude.ai/artifact/Sp7qvnYRYaDfttrEtrX1fv)). The theme system stays as it is (root `CLAUDE.md`, rule 10): only token values and a few new tokens change.

## Options considered
1. **A · Mercado** — cream background, tomato-terracotta accent, olive green second color, serif titles (Fraunces) with Inter text. Warm, cookbook feel. Recommended in the mockups.
2. **B · Huerto** — white background, herb green accent, paprika orange for small highlights, one clean sans font (DM Sans). Calm and fresh, close to a modern utility app.
3. **C · Fiesta** — cream background, rosa mexicano accent with saffron yellow, colored headers, bold rounded shapes (Bricolage Grotesque, Nunito Sans).

All three are free. A custom font adds one free Google Fonts package (open license). The system font (San Francisco, Roboto) was the no-package alternative.

## Decision
Option 2, **B · Huerto**. The owner chose "B · Huerto" on 2026-12-19.

Theme tokens (RGB triplets in `apps/recipes/src/global.css`):

| Token | Light | Dark |
|---|---|---|
| `background` | 255 255 255 | 18 21 19 |
| `card`, `popover` | 255 255 255 | 25 30 26 |
| `secondary`, `muted` | 242 245 239 | 33 40 34 |
| `foreground` | 22 32 26 | 236 241 236 |
| `muted-foreground` | 86 99 90 | 162 174 164 |
| `border`, `input` | 222 228 218 | 45 53 47 |
| `primary`, `ring` | 45 106 62 | 127 195 146 |
| `primary-foreground` | 255 255 255 | 14 26 18 |
| `accent` (selected tab, tints) | 226 239 228 | 30 48 36 |
| `accent-foreground` | 31 78 44 | 168 217 181 |
| `highlight` (new: ticks, small accents) | 179 95 18 | 240 163 92 |
| `favorite` | 194 65 12 | 251 146 60 |

Measured contrast (light): text on background 16.7:1, muted text 6.3:1, white on primary 6.5:1, accent text on accent 8.1:1, highlight on white 4.6:1. Dark: text 16.1:1, muted 8.0:1, primary text on primary 8.6:1.

Shape: 12 px card radius, 8 px for inputs and small tiles, 10 px for chips and buttons. Cards use a 1 px border and no shadow.

Font: **DM Sans** for titles and text, loaded with `expo-font` from `@expo-google-fonts/dm-sans` (free, SIL Open Font License; only the weights used are bundled: 400, 500, 700). The owner chose "DM Sans, as in the mockup" over the system font on 2026-12-19.

## Consequences
- Every screen keeps using tokens only; the restyle mostly changes classes and token values, not logic.
- The redesign ships as task 10 in small PRs (see the spec), before web hosting, which becomes task 11.
- The mockup's "Apariencia" theme switch in Ajustes is a suggestion only; it is built only if the owner asks.
