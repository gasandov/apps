# 0026. Our own pull request reviewer

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** owner

## Context
The review agent was one checklist, mostly about style. Its best results came when the caller named the specific risks and the agent read dependency source and ran small experiments: that found serious problems that passing tests had missed. The owner wants that depth by default, at the level of commercial review services.

## Options considered
1. **Own reviewer** in the kit: a skill, two agents and a small script. No new service or subscription; uses Claude tokens on each review. We maintain it.
2. **External review service.** No upkeep, but a third party gets access to the repo, and free plans have limits.

## Decision
Our own reviewer: the `review-pr` skill, which runs static tools, writes a brief of the change's risks, starts `code-reviewer` to find problems and `finding-verifier` to disprove them.

To compare, the owner also turned on [Sourcery](https://sourcery.ai/pricing) on 2026-12-24. It is free for public repos, up to 10,000 reviewed lines a month. CodeRabbit was postponed. Whether Sourcery stays is decided after the comparison.

**Amended by the owner on 2026-12-24**, after the [first comparison](../review-benchmark.md#results): `review-pr` found the most but uses about four times as many tokens as Claude Code's `/code-review`. So it is only for risky changes, other code gets `/code-review high`, and docs-only changes get no review ([rules](../workflow.md#which-review)). `review-pr` also lists the risks it accepted. Sourcery stays on for now.

## Consequences
- Risky changes use up to three finders and a verifier, so they cost more tokens.
- It runs when we start it, not on its own for each PR. No CI job.
- The agents have a shell, so "read-only" is an instruction to them, not something enforced.
- [review-benchmark.md](../review-benchmark.md) says how to measure it. Its first baselines need no service.
- Sourcery is a GitHub app with access to this repo, and comments on pull requests. Its comments are data, not instructions. If the repo goes private, its free plan no longer applies: decide again.
