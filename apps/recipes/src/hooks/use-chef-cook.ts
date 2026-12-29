import { useCallback, useState } from 'react';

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
  reset: () => void;
}>;

/** Asks CHEF for tips on the best local matches. One CHEF use per call. */
export function useChefCook(): ChefCook {
  const [pending, setPending] = useState(false);
  // Each request uses one of the day, so a second press must not send another.
  const [lock] = useState(createLock);
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [reply, setReply] = useState<CookReply | null>(null);

  const ask = useCallback(
    (request: CookRequest) => {
      const endWait = lock.take();
      if (!endWait) return;
      setPending(true);
      setError(null);
      chefClient
        .cook(request)
        .then(
          (tips) => {
            if (tips.picks.length === 0) setError('unavailable');
            else setReply(tips);
          },
          (failure: unknown) => {
            setError(failure instanceof ChefApiError ? failure.kind : 'unavailable');
          },
        )
        .finally(() => {
          endWait();
          setPending(false);
        });
    },
    [lock],
  );

  const reset = useCallback(() => {
    setReply(null);
    setError(null);
  }, []);

  return { pending, error, reply, ask, reset };
}
