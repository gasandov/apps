# Monorepo rules (apply to every app here)

This repository is a monorepo that holds a reusable development kit and every app built with it.

## Layout
- `apps/<name>/` — one folder per app (first app: `apps/recipes`). Each app may add its own `CLAUDE.md` with app-specific rules.
- `packages/<name>/` — code shared by more than one app.
- `docs/` — workflow, decision records (`docs/decisions/`) and specs (`docs/specs/`).
- `.claude/skills/` and `.claude/agents/` — the reusable development cycle.

## Hard rules
1. **Ask before deciding.** Never choose a stack, library, service, hosting provider, paid plan or data model on your own. Present 2–4 options with costs and a recommendation, wait for the owner's answer, then record it with the `record-decision` skill.
2. **Free first.** Prefer free tiers and free/open-source tools. State any recurring cost before proposing it.
3. **Language.** All code, comments, commit messages, docs and PRs are in **English**. All user-facing text (UI labels, messages, notifications, emails) is in **Spanish**, kept in translation files, never hard-coded in components.
4. **Pull requests only.** Never push to `main`. Work on a branch, open a PR targeting `main`, and let the owner review and merge. Keep PRs small and focused: **at most 40 changed files** unless it is truly unavoidable (say why in the PR). Split larger work into stacked PRs.
5. **No secrets in the repo.** The repo is public. Keys go in environment variables or the platform's secret store; commit only `.env.example`.
6. **Checks run locally first.** Husky hooks run lint-staged on commit, and on push the type check and only the tests that the change touches (`pnpm test:related`). Don't run the full suites locally: CI runs them on every PR to `main`, and must pass before merging. Keep workflows PR-only, path-filtered and short. Never add a workflow or job without saying what it costs in minutes.
7. **No needless type assertions.** Don't write `x as T` (or `!`) when narrowing, a type guard or a better type works. If one is truly needed, add a comment saying why.
8. **Clean code basics.** One import statement per module, type imports included (`import { a, type B }`); component props are read-only (`Readonly<Props>` or `readonly` fields); object shorthand (`{ bold }`, not `{ bold: bold }`); no copy-pasted branches (merge identical `switch` cases, pull repeated JSX into one place). ESLint enforces what it can (`import/no-duplicates`, `react/prefer-read-only-props`, `object-shorthand`, `no-duplicate-case`) on all code, generated UI components included.
9. **Tests with logic.** Business logic (calculations, parsing, data transforms) ships with automated tests. Screens get a manual check list in the PR.
10. **Theme colors only.** Every app uses the same theme system: color roles defined once as tokens (CSS variables with light and dark values in the app's `global.css`), used through classes such as `bg-primary`, `text-muted-foreground` or `accent-<token>` for icon colors. Never hard-code a color (`#e11d48`, `rgb(…)`) in code; if no token fits, add one to the theme. Each app may have its own palette, but not its own system. ESLint enforces it (`no-restricted-syntax` on hex, `rgb()` and `hsl()` literals in `src/`).

11. **No duplication across the monorepo.** Types, constants and pure functions used by more than one app or module live once in `packages/<name>/` (today `@apps/shared`) and are imported from there. Before adding a constant, type or helper, search for an existing one; if a second place needs it, move it to a package instead of copying.
12. **Design principles.** Apply SOLID and DRY pragmatically, without over-engineering: one reason to change per module/function/component (single responsibility: keep UI, data access and business logic apart); extend through new code rather than editing working code (open/closed); depend on small interfaces or props, not concrete implementations (dependency inversion, interface segregation); callers must be able to swap implementations without surprises (Liskov); don't repeat knowledge (DRY, see rule 11) but don't merge things that only look alike; keep it simple (KISS) and build only what the spec needs (YAGNI). Prefer small pure functions, and name things for what they do.
13. **Base UI components stay generic.** Never edit `components/ui` (copied from gluestack) for one app's look. Add the look from outside: theme tokens, classes and thin components on top, such as `apps/recipes/src/components/fields/`. They move to `packages/ui` when the second app starts ([0010](docs/decisions/0010-app-tooling.md)).
14. **React with care.** Before writing, changing or reviewing a component or hook, read the `react-practices` skill (`.claude/skills/react-practices/SKILL.md`), subagents included. Avoid `useRef`, except for a handle to an element: state, a value worked out while rendering, `useEffectEvent` or a small store is almost always right. Write optional props and fields as `code?: string`, not `code: string | undefined` (ESLint enforces this one).

## Development cycle
Follow `docs/workflow.md`: spec → decisions → plan → build → review → release. Each step has a skill in `.claude/skills/`.

## Token budget
Keep cost low: follow `docs/token-budget.md` (right-size models, narrow reads, short command output, no repeated checks, few screenshots, review agents on demand).
