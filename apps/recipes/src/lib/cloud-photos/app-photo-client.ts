import { API_URL } from '../chef/config';

import { createPhotoClient } from './client';

export const appPhotoClient = createPhotoClient({ baseUrl: API_URL });
