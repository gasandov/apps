import type { Context } from 'hono';
import { closeRevoked, type SpaceRooms } from './connections';
import { within } from './time-limit';

/** How long a reply waits for connections to close. */
const CLOSING_MS = 2_000;

/**
 * Waits for a change that may remove devices, then closes their open connections. The caller waits
 * only a moment for that: the change is done, and the reply may hold a code that is shown once.
 * `waitUntil` lets it finish after the reply, or if the caller hangs up halfway.
 */
export async function thenCloseRevoked<T extends object | undefined>(
  {
    env,
    executionCtx,
  }: Pick<Context<{ Bindings: { readonly SYNC_SPACE: SpaceRooms } }>, 'env' | 'executionCtx'>,
  change: Promise<T>,
): Promise<T> {
  const closing = change.then(async (result) => {
    if (result && 'spaceId' in result && typeof result.spaceId === 'string') {
      await closeRevoked(env.SYNC_SPACE, result.spaceId);
    }
  });
  executionCtx.waitUntil(closing);
  const result = await change;
  await within(CLOSING_MS, closing).catch(() => console.warn('Still closing revoked connections'));
  return result;
}
