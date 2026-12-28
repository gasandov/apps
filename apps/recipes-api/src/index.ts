import { env } from 'cloudflare:workers';
import { app } from './app';
import { googleConfig, loadGoogleSignIn } from './google/sign-in';

export { DeviceCounter } from './guard/device-counter';
export { SyncSpace } from './sync/space';

// Now and not in the first sign-in, as starting has 1 s of CPU and a request only 10 ms. Without the
// owner's setup nothing is loaded. Never wait for it here: if it didn't end, no route would work. If it
// fails, a sign-in tries again.
const google = googleConfig(env);
if (google) {
  void loadGoogleSignIn(google).catch(() => console.error('Google sign-in could not be loaded'));
}

export default app;
