import { API_URL } from '@/lib/chef/config';
import { getDeviceId } from '@/lib/chef/device-id';
import { deviceStorage } from '@/lib/chef/device-storage';
import { getTurnstileToken } from '@/lib/chef/turnstile';
import { newId } from '@/lib/uuid';

import { createSyncClient } from './client';
import { createMembershipStore, SYNC_DEVICE_ID_KEY } from './membership';
import { membershipStorage } from './membership-storage';

export const appSyncClient = createSyncClient({
  baseUrl: API_URL,
  getDeviceId: () => getDeviceId(membershipStorage, newId, SYNC_DEVICE_ID_KEY),
  getTurnstileToken,
});

/**
 * The app's one membership. Import it in `app/_layout.tsx`, not only in a screen: the first sync's
 * mark must be read before the recipes load. The rest is read when someone asks for the state.
 */
export const appMembership = createMembershipStore({
  client: appSyncClient,
  storage: membershipStorage,
  marks: deviceStorage,
  newId,
});
