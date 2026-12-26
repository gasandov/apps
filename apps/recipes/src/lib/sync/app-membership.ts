import { newId } from '@/lib/uuid';

import { API_URL } from '../chef/config';
import { getDeviceId } from '../chef/device-id';
import { deviceStorage } from '../chef/device-storage';
import { getTurnstileToken } from '../chef/turnstile';

import { createSyncClient } from './client';
import { createMembershipStore } from './membership';
import { membershipStorage } from './membership-storage';

/** The app's one membership. Nothing is read until someone asks for its state. */
export const appMembership = createMembershipStore({
  client: createSyncClient({
    baseUrl: API_URL,
    getDeviceId: () => getDeviceId(deviceStorage, newId),
    getTurnstileToken,
  }),
  storage: membershipStorage,
  marks: deviceStorage,
  newId,
});
