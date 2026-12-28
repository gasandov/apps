import { env } from 'cloudflare:workers';
import { app } from './app';
import { googleConfig, loadGoogleSignIn } from './google/sign-in';

export { DeviceCounter } from './guard/device-counter';
export { SyncSpace } from './sync/space';

// Now and not in the first sign-in, as starting has 1 s of CPU and a request only 10 ms. Without the
// owner's setup nothing is loaded. If it fails, the rest of the API works and a sign-in tries again.
const google = googleConfig(env);
if (google) {
  await loadGoogleSignIn(google).catch(() => console.error('Google sign-in could not be loaded'));
}

export default app;
