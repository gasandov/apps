import { useCallback, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind, CookReply, CookRequest } from '@/lib/chef/types';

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
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [reply, setReply] = useState<CookReply | null>(null);

  const ask = useCallback(
    (request: CookRequest) => {
      if (pending) return;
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
        .finally(() => setPending(false));
    },
    [pending],
  );

  const reset = useCallback(() => {
    setReply(null);
    setError(null);
  }, []);

  return { pending, error, reply, ask, reset };
}
