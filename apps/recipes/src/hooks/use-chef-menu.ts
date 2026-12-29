import { useState } from 'react';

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
  /** Forgets the plan, also one CHEF is still making. */
  reset: () => void;
}>;

type Status = Pick<ChefMenu, 'pending' | 'error' | 'reply'>;

const IDLE: Status = { pending: false, error: null, reply: null };

/** Asks CHEF for a week's menu. The plan is only a proposal: nothing is saved here. */
export function useChefMenu(): ChefMenu {
  const [status, setStatus] = useState(IDLE);

  function generate(request: MenuRequest) {
    if (status.pending) return;
    const asking: Status = { ...status, pending: true, error: null };
    setStatus(asking);
    // Any other status means a `reset` or a newer request, so this plan or error is ignored.
    const finish = (result: Partial<Status>) =>
      setStatus((current) =>
        current === asking ? { ...asking, ...result, pending: false } : current,
      );
    chefClient.menu(request).then(
      (plan) => finish(plan.items.length === 0 ? { error: 'unavailable' } : { reply: plan }),
      (failure: unknown) =>
        finish({ error: failure instanceof ChefApiError ? failure.kind : 'unavailable' }),
    );
  }

  return { ...status, generate, reset: () => setStatus(IDLE) };
}
