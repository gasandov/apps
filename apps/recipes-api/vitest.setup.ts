import { blockNetwork } from '@apps/shared/src/testing/block-network';

// Before each test file imports anything. Only the local server of some tests can be reached.
blockNetwork(globalThis, (address) =>
  /^(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/]|$)/.test(address),
);
