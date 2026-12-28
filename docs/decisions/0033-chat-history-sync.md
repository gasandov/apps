# 0033. Sync the latest 50 messages of each recipe's chat

- **Date:** 2026-12-28
- **Status:** Accepted
- **Decided by:** owner

## Context
People can ask CHEF about a saved recipe, and each recipe keeps its conversation on the device. The owner wants the history on every synced device (2026-12-20). Messages take up room in the sync space, which recipes need more. The general CHEF chat isn't offered in the app today, as its tab is hidden.

## Options considered
1. **The latest 50 messages of each recipe's chat.** CHEF itself only reads the latest 20.
2. **Don't sync chats:** all the space stays free for recipes.

Syncing everything, or several conversations, was considered while the general chat was still in the question.

## Decision
Option 1. Deleting a recipe for good deletes its chat too. The general chat stays on each device.

## Consequences
- Older messages are deleted from every device of the space, so the app must not promise a complete history.
- If the space is full, recipes matter more than messages: the task says how a chat never keeps a recipe from syncing.
- If the CHEF tab comes back, whether its chat syncs is a new question.
