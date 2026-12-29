import { useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind, MenuReply, MenuRequest } from '@/lib/chef/types';
import { createLock } from '@/lib/lock';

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
  // Each request uses one of the day, so a second press must not send another.
  const [lock] = useState(createLock);

  function generate(request: MenuRequest) {
    const endWait = lock.take();
    if (!endWait) return;
    setStatus((current) => ({ ...current, pending: true, error: null }));
    // After a `reset` nobody waits for it, so its plan or error is ignored.
    const finish = (result: Partial<Status>) => {
      if (endWait()) setStatus((current) => ({ ...current, ...result, pending: false }));
    };
    chefClient.menu(request).then(
      (plan) => finish(plan.items.length === 0 ? { error: 'unavailable' } : { reply: plan }),
      (failure: unknown) =>
        finish({ error: failure instanceof ChefApiError ? failure.kind : 'unavailable' }),
    );
  }

  function reset() {
    lock.free();
    setStatus(IDLE);
  }

  return { ...status, generate, reset };
}
