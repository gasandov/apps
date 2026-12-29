import { API_URL } from '@/lib/chef/config';
import { isOnline } from '@/sync/online';

import { appMembership } from './app-membership';
import { createGoogleEntry } from './google-entry';
import { createGoogleSignIn } from './google-sign-in';

/** The app's one way in with Google. Only the web version offers it for now (S7.3). */
export const appGoogleEntry = createGoogleEntry({
  membership: appMembership,
  signIn: createGoogleSignIn({
    apiUrl: API_URL,
    storage: {
      getItem: (key) => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: (key) => sessionStorage.removeItem(key),
    },
  }),
  isOnline,
  goTo(address, onReturn) {
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) {
        window.removeEventListener('pageshow', onPageShow);
        onReturn();
      }
    };
    window.addEventListener('pageshow', onPageShow);
    window.location.assign(address);
  },
  stay: () => window.stop(),
});
