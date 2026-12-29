---
name: build-feature
description: Implement one planned task as a branch and pull request with code, tests and Spanish UI strings. Use for each task in a spec's Tasks list.
---
# Build a feature task

1. Pick the next unchecked task from the spec. Create a branch `feat/<app>/<short-name>` from the latest `main`.
2. Implement it following the root and app `CLAUDE.md` rules, including design principles (rule 12: SOLID, DRY, single responsibility). For components and hooks, read the `react-practices` skill first. Code and comments in English; every user-facing string in Spanish, in the app's translation files.
3. Add or update automated tests for any logic. Run the app's lint, type check and tests locally; fix failures. Keep command output short: see "Keep output small" below.
4. Before opening the PR, run `test-writer` (only if logic changed), then the review that `docs/workflow.md` ("Which review") asks for: `review-pr` for risky changes, `/code-review high` for other code, none for docs only. Fix the real problems. If you are a subagent, stop here and tell your caller which review the branch needs; the PR is opened after that. Do NOT run `spanish-ui-checker` or `ux-reviewer` here: the owner is a native Spanish speaker and reviews every text, and UX rules (theme tokens, a11y, contrast) are followed while building. Run them only when the owner asks.
5. Open a PR to `main` using the PR template. Include a manual check list for any screen changes.
6. Tick the task in the spec in the same PR. Never merge it yourself; the owner merges.

## Keep output small
Never read full logs. Run checks quietly and look only at failures:
- Tests: run only those that the change touches, once (`pnpm test:related` after committing; CI runs them all), with `2>&1 | tail -n 40`. If something fails, re-run only the failing tests (`pnpm test -- <path or -t name>`), not the full suite.
- Lint, type check, install and builds: pipe through `tail -n 30` (or `grep -E "error|warning" | head -n 30`). Don't print passing results.
- Read only the lines or files you need (`Read` with offset/limit, `grep -n`); don't `cat` large files or whole diffs. Use `git diff --stat` first.
