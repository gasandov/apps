# 0011. Local Git hooks first, lean CI

- **Date:** 2026-12-18
- **Status:** Accepted
- **Decided by:** owner

## Context
The owner wants checks to run on the developer's machine so CI time isn't wasted, and to stay well inside GitHub Actions limits. (Standard GitHub-hosted runners are free for public repositories, but that can change and the repo may go private.)

## Decision
- **Husky** + **lint-staged**: pre-commit formats and lints staged files; pre-push runs type check and tests. Since 2026-12-29, only the tests that the change touches (see the amendment).
- CI runs only on pull requests to `main` (not on pushes), cancels superseded runs, has short timeouts, and the apps job only runs when app or package files change.
- PRs stay at or under 40 changed files when possible.

## Amendment: only the related tests locally (2026-12-29)
The full suites grew to almost 4,000 tests, and ran before every push and again on GitHub. The owner chose to run locally only the tests of what a change touches, and to let GitHub run them all. `scripts/test-related.mjs` finds them from the imports of the files that changed since `main`.

What only CI catches: an app test broken by a change in `packages/shared`, in a dependency or in the test setup (Jest doesn't follow those), or by a changed text in `es.ts` (left out, as every screen uses it), or one that depends on a file without importing it. So nothing is merged until CI passes on the last commit. A stacked PR gets CI only once its base is `main`.

## Consequences
Contributors need `pnpm install` once so the hooks are installed. A required status check for the apps job would stay pending on docs-only PRs because of the path filter; don't make it required without changing that.
