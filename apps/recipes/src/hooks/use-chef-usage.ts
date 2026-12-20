import { useCallback, useEffect, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind, Usage } from '@/lib/chef/types';

export type ChefUsageState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; usage: Usage }>
  | Readonly<{ status: 'error'; kind: ChefErrorKind }>;

/** How many CHEF requests are left today. Asks on mount; `reload` asks again. */
export function useChefUsage(): { state: ChefUsageState; reload: () => void } {
  const [state, setState] = useState<ChefUsageState>({ status: 'loading' });

  const load = useCallback(() => {
    chefClient.usage().then(
      (usage) => setState({ status: 'ready', usage }),
      (error: unknown) =>
        setState({
          status: 'error',
          kind: error instanceof ChefApiError ? error.kind : 'unavailable',
        }),
    );
  }, []);

  // The state starts as 'loading', so the first load only has to fetch.
  useEffect(load, [load]);
  const reload = useCallback(() => {
    setState({ status: 'loading' });
    load();
  }, [load]);
  return { state, reload };
}
