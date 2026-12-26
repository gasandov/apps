import { API_URL } from '@/lib/chef/config';
import { getDeviceId } from '@/lib/chef/device-id';
import { deviceStorage } from '@/lib/chef/device-storage';
import { getTurnstileToken } from '@/lib/chef/turnstile';
import { newId } from '@/lib/uuid';

import { createSyncClient } from './client';
import { createMembershipStore, SYNC_DEVICE_ID_KEY } from './membership';
import { membershipStorage } from './membership-storage';

/** The app's one membership. Nothing is read until someone asks for its state. */
export const appMembership = createMembershipStore({
  client: createSyncClient({
    baseUrl: API_URL,
    getDeviceId: () => getDeviceId(membershipStorage, newId, SYNC_DEVICE_ID_KEY),
    getTurnstileToken,
  }),
  storage: membershipStorage,
  marks: deviceStorage,
  newId,
});
