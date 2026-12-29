import { useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind, CookReply, CookRequest } from '@/lib/chef/types';
import { createLock } from '@/lib/lock';

export type ChefCook = Readonly<{
  pending: boolean;
  /** Why CHEF gave no tips; cleared by the next try. */
  error: ChefErrorKind | null;
  reply: CookReply | null;
  ask: (request: CookRequest) => void;
  /** Forgets the tips, also those CHEF is still writing. */
  reset: () => void;
}>;

type Status = Pick<ChefCook, 'pending' | 'error' | 'reply'>;

const IDLE: Status = { pending: false, error: null, reply: null };

/** Asks CHEF for tips on the best local matches. One CHEF use per call. */
export function useChefCook(): ChefCook {
  const [status, setStatus] = useState(IDLE);
  // Each request uses one of the day, so a second press must not send another.
  const [lock] = useState(createLock);

  function ask(request: CookRequest) {
    const endWait = lock.take();
    if (!endWait) return;
    setStatus((current) => ({ ...current, pending: true, error: null }));
    // After a `reset` nobody waits for it, so its tips or error are ignored.
    const finish = (result: Partial<Status>) => {
      if (endWait()) setStatus((current) => ({ ...current, ...result, pending: false }));
    };
    chefClient.cook(request).then(
      (tips) => finish(tips.picks.length === 0 ? { error: 'unavailable' } : { reply: tips }),
      (failure: unknown) =>
        finish({ error: failure instanceof ChefApiError ? failure.kind : 'unavailable' }),
    );
  }

  function reset() {
    lock.free();
    setStatus(IDLE);
  }

  return { ...status, ask, reset };
}
