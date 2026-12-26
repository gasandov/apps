import { useSyncExternalStore } from 'react';

import { appMembership } from '@/lib/sync/app-membership';
import type { MembershipState } from '@/lib/sync/membership';

/** This device's place in a sync space, also when another tab changes it. */
export function useMembership(): MembershipState {
  return useSyncExternalStore(appMembership.watch, appMembership.getState, appMembership.getState);
}
