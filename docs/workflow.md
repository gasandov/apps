# Development cycle

Every app and feature goes through the same steps. Each step has a Claude skill.

| Step | Skill | Output |
|---|---|---|
| 1. Spec | `write-spec`, `ux-design` | `docs/specs/<app>-<feature>.md`, with screens, flows and palette chosen by the owner |
| 2. Decisions | `record-decision` | `docs/decisions/NNNN-<title>.md`, after the owner chooses |
| 3. Plan | `plan-feature` | Task list in the spec, split into small PRs |
| 4. Build | `build-feature` | Branch + PR with code, tests and Spanish strings |
| 5. Review | `review-pr` for risky changes, `/code-review high` for other code ([which one](#which-review)); `test-writer` first, only if logic changed | Confirmed findings fixed before the owner reviews |
| 6. Release | `prepare-release` | Version, changelog, release checklist |

New app: run the `new-app` skill first, which creates `apps/<name>/` with its own `CLAUDE.md`.

Token budget: see [token-budget.md](token-budget.md). In short: `spanish-ui-checker` and `ux-reviewer` are **on demand only** (the owner asks for them, e.g. for a deep-dive review). The owner reviews Spanish text personally; UX is handled in planning (`ux-design`) and by the theme/a11y rules while building. Agents must not read full test/lint logs (see `build-feature`, "Keep output small").

Review: [review-learnings.md](review-learnings.md) holds what the owner has taught the reviewer; [review-benchmark.md](review-benchmark.md) says how to measure it.

UX: [docs/ux-guidelines.md](ux-guidelines.md) holds the shared design, flow and accessibility rules used by the `ux-design` skill and the `ux-reviewer` subagent.

## Which review
Every PR gets one of these before it is opened ([0026](decisions/0026-own-pr-reviewer.md)):

| Change | Review |
|---|---|
| Touches data, sync, sign-in or security, money, SQL or deploys, **however small** | `review-pr` |
| Any other code | Claude Code's `/code-review high` |
| Docs only | None: read the diff |

When in doubt, use `review-pr`. It finds more, but uses about four times as many tokens ([results](review-benchmark.md#results)).

## Branches and PRs
- Branch names: `feat/<app>/<short-name>`, `fix/<app>/<short-name>`, `kit/<short-name>` for kit changes.
- One PR per task, at most 40 changed files (split into stacked PRs if needed). PRs target `main`; `main` is protected (no direct pushes, no force pushes).
- Before pushing, the Husky hooks must pass. Locally we run only the tests that a change touches (`pnpm test:related`); CI runs them all on the PR ([0011](decisions/0011-local-hooks-lean-ci.md)).
- The owner reviews and merges.

## Decisions
Anything with lasting impact (stack, services, data model, cost) is the owner's call. Claude proposes options; the owner picks; Claude records it.
