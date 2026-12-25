# Review benchmark

How to tell whether `review-pr` is better than other reviewers, on real changes of this repo with known bugs.

> **This page is the answer key.** No reviewer may see it, nor any later commit, PR or learning.

## Reviewers
- **A.** `review-pr` (this kit).
- **B.** Claude Code's built-in `/code-review`, always at the same effort level.
- **C.** The old `code-reviewer` agent: `git show 2586115:.claude/agents/code-reviewer.md`, saved as `old-code-reviewer.md` with that `name`.
- **D.** Sourcery, on trial ([0026](decisions/0026-own-pr-reviewer.md)). On new pull requests, note its findings next to those of `review-pr` for the same commit.

## Changes to review
Always review the **buggy commit**, not the PR's final version, which often has the fix. The base is its parent.

| # | PR | Buggy commit | Fix | Known bug | Checked by |
|---|---|---|---|---|---|
| 1 | 11 | `af4ff0a` | `cbc9252` | If saved data can't be read, the app carries on with an empty store and saves over it. Also: editing a recipe gives its rows new IDs. | Reading (overwrite); test (IDs) |
| 2 | 15 | `3175269` | `bca45f6` | Saving an edit rounds ⅓ to 0.33 and makes fixed quantities scale. | Test |
| 3 | 17 | `a5eb68a` | `5e9589a` | Photos are saved by absolute path, which breaks when iOS moves the app's folder. On web, a photo counts as saved before its transaction completes. | Reading |
| 4 | 22 | `349293b` | `319f69c` | A grocery line's key depends on the rest of the week, so ticks get lost when the menu changes. | Test |
| 5 | 25 | `41846a4` | `bb46907` | The grocery list counts days marked as eating out. | Test |
| 6 | 54 | `77e62ef` | `625b707` | An ingredient whose unit isn't a known code ("tazas") loses its quantity. | Test |
| 7 | 55 | `e498839` | `c760fc6` | The vision model answers in another shape, so screenshot import always fails. | Test |
| 8 | 69 | `5705f48` | `57591dc` | expo-audio exports no `AudioRecorder` on web, so dictation crashes there. | Reading, with the source of expo-audio 58.0.12 |
| 9 | 97 | `9e2af46` | `2e8e98b` | A mistyped code uses up a join attempt, and a request refused by the network limit uses up the device's. | Test |
| 10 | 99 | `d8d43e2` | none | No known bug: measures false alarms. | No later fix found |
| 11 | 82 | `8a28dc2` | none | No known bug: measures false alarms. | No later fix found |

"Test" means that the fix's own tests, run on the code before the fix, fail on that behaviour. "Reading" means that the bug and its fix were found in the code but not run.

Spares: PR 12 (`d87597e`, fixed in `30e90da`: 999.6 g shows as 1000 g, not 1 kg; by test) and PR 101 (`a004c6c`, fixed in `f3bbed8`, not merged yet: a photo is never deleted if the first save fails; by reading). A bug can also be planted in a clean change; write it down here first.

## Setup, per change
Use a new repository that holds only the history up to that commit. The fixes are still public on GitHub and in other local checkouts: tell every reviewer not to open them, and discard a run that does.

```sh
git init -b main <folder> && cd <folder>
git config core.hooksPath /dev/null
git fetch --no-tags <path to this repo> <full SHA of the buggy commit>
git checkout -B main FETCH_HEAD^
# Copy in: scripts/review-scan.mjs, .claude/skills/review-pr/, .claude/agents/{code-reviewer,finding-verifier,old-code-reviewer}.md
git add -A && git commit -m "Add review tools"
git update-ref refs/remotes/origin/main main
git checkout -b pr && git cherry-pick <full SHA of the buggy commit>
pnpm install
```

Don't copy this page, the learnings or decision 0026. Skip step 1.1 of the skill (there is nothing to fetch). Give every reviewer the same one-line description, without hints. For an external service, push the same two commits as a PR in a separate repository.

## Run and label
1. Run each reviewer in a new session started in that folder, so none sees another's answer. Note the time and tokens.
2. Put all findings in one list, without the reviewer's name, in random order and in the same format.
3. The owner, or someone who didn't run the reviews, labels each one: **important** (real, worth fixing before merging), **minor** (real, small) or **false alarm**. Check it in the code first.
4. Only then add the names back. A known bug counts as found if the finding names its cause and effect, not just the file.

Compare: known bugs found (of 13 in rows 1 to 9; rows 1, 2, 3 and 9 have two each), other important findings, false alarms, and time and tokens. Eleven changes show large differences only. Results vary between runs, so repeat close ones.

## Results

### 2026-12-24: rows 1, 6 and 9
One run each, with Opus 5.6. `/code-review` ran at `high`. Sourcery did not take part.

| # | Reviewer | Known bugs found | Time | Tokens, cached ones included |
|---|---|---|---|---|
| 1 | `review-pr` | 2 of 2 | 17 min | 4.7 M |
| 1 | `/code-review` | 2 of 2 | 5 min | 1.2 M |
| 1 | Old `code-reviewer` | 2 of 2 | 5 min | 0.7 M |
| 6 | `review-pr` | 1 of 1 | 10 min | 3.1 M |
| 6 | `/code-review` | 1 of 1 | 4 min | 1.0 M |
| 6 | Old `code-reviewer` | 1 of 1 | 2 min | 0.4 M |
| 9 | `review-pr` | 2 of 2 | 14 min | 4.9 M |
| 9 | `/code-review` | 2 of 2 | 5 min | 1.0 M |
| 9 | Old `code-reviewer` | 2 of 2 | 2 min | 0.3 M |

An agent that didn't know who wrote what labelled the 29 other findings that not all three reported:

| Reviewer | Important | Minor | False alarms |
|---|---|---|---|
| `review-pr` | 2, and 1 not settled | 16 | 0 |
| `/code-review` | 0 | 5 | 0 |
| Old `code-reviewer` | 0 | 9 | 2, one of them a judgement call |

- **Important, only from `review-pr`** (both in row 1): phones lose an edit made while the app reloads its own save, and every edit makes the storage grow for good. The unsettled one (row 6) is that an AI reply in another shape makes every import fail.
- **Only from `/code-review`:** one minor finding, about a device clock that was fast.
- **Limits:** three changes and one run each show only large differences. The known bugs were too easy to tell the reviewers apart. Findings that all three reported were not labelled.
