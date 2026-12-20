import { useCallback, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind, MenuReply, MenuRequest } from '@/lib/chef/types';

export type ChefMenu = Readonly<{
  pending: boolean;
  /** Why CHEF gave no plan; cleared by the next try. */
  error: ChefErrorKind | null;
  /** CHEF's last plan, kept until `reset`. */
  reply: MenuReply | null;
  generate: (request: MenuRequest) => void;
  reset: () => void;
}>;

/** Asks CHEF for a week's menu. The plan is only a proposal: nothing is saved here. */
export function useChefMenu(): ChefMenu {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [reply, setReply] = useState<MenuReply | null>(null);

  const generate = useCallback(
    (request: MenuRequest) => {
      if (pending) return;
      setPending(true);
      setError(null);
      chefClient
        .menu(request)
        .then(
          (plan) => {
            if (plan.items.length === 0) setError('unavailable');
            else setReply(plan);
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

  return { pending, error, reply, generate, reset };
}
