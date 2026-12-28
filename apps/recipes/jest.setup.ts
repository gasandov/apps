import { blockNetwork } from '@apps/shared/src/testing/block-network';

// `setupFiles` in package.json: it runs before each test file imports anything.
blockNetwork(globalThis);
