---
name: new-app
description: Start a new app in this monorepo under apps/<name> with its own CLAUDE.md and first spec. Use when the owner wants to begin a new app.
---
# Start a new app

1. Ask the owner for the app's name (folder name in kebab-case), its purpose, platforms (iOS, Android, web) and whether it reuses existing packages.
2. Stack, backend and hosting are decisions: use `record-decision` for each one that is not already decided for this monorepo. Reuse earlier decisions when the owner agrees.
3. Create `apps/<name>/CLAUDE.md` with: purpose, platforms, decided stack (linking decision records), app-specific rules. Root rules always apply.
4. Run `write-spec` for the app's first version.
5. Only scaffold code after the spec is approved, in its own PR. Copy the shared lint rules from an existing app's `eslint.config.js`, including the theme-colors-only block (root rule 10), and define the app's color tokens in its theme before building screens. When it is the second app, first move the base UI components from `apps/recipes/src/components/ui` to `packages/ui`, in their own PR, and clean up the app-specific edits in them ([0010](../../../docs/decisions/0010-app-tooling.md)).
