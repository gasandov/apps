import { newId } from '@/lib/uuid';

import { createChefClient } from './client';
import { API_URL } from './config';
import { getDeviceId } from './device-id';
import { deviceStorage } from './device-storage';
import { getTurnstileToken } from './turnstile';

/** The app's one CHEF API client; screens call `chefClient.chat(...)`, `.menu(...)` and `.usage()`. */
export const chefClient = createChefClient({
  baseUrl: API_URL,
  getDeviceId: () => getDeviceId(deviceStorage, newId),
  getTurnstileToken,
});
