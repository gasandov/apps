# Token budget

Rules that keep agent cost low. Every agent and skill follows them.

1. **Right-size the model.** Mechanical work (renames, lint fixes, doc edits, writing tests) uses a small model (`haiku`/`sonnet`). Keep the largest model for planning, design and hard bugs. Subagents set `model:` in their frontmatter.
2. **Small always-loaded context.** `CLAUDE.md` files and memory load on every session: keep them short, rules only. Put detail in `docs/` and link it; agents read it only when relevant.
3. **One task per thread, short threads.** Long threads resend their whole history every turn. When a thread gets long, summarize and continue in a new one.
4. **Few subagents.** Each starts cold. Per PR only `test-writer` (if logic changed) and the review that [workflow.md](workflow.md#which-review) asks for. `review-pr` is the costly one, so it is only for risky changes: one to three `code-reviewer` agents, plus one `finding-verifier` if there are findings. Finding hard bugs needs the largest model; checking one stated claim doesn't, so the verifier uses `sonnet`. `spanish-ui-checker` and `ux-reviewer` are on demand only.
5. **Narrow reads.** `git diff --stat` first, then grep and read by line range. Do not read lockfiles, generated or vendored code (`pnpm-lock.yaml`, `src/components/ui/`) unless the task is about them (`.claude/settings.json` denies reading them by default).
6. **Don't repeat passed checks.** If nothing changed since they last passed, don't run them again. Run only the tests that the change touches (`pnpm test:related`): the push hook runs those, and CI runs them all.
7. **Few images.** Screenshots cost many tokens. Take them only to verify a UI change, at 1x scale, and don't attach them to every PR.
8. **Short command output.** Tail test, lint and build output (`| tail -n 40`) and re-run only failing tests.
