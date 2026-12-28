import { blockNetwork } from '@apps/shared/src/testing/block-network';

// Test only: the Worker of `test-room.ts` runs in its own process, where Vitest's setup doesn't.
// Calls to its own rooms and database don't go through these.
blockNetwork(globalThis);
