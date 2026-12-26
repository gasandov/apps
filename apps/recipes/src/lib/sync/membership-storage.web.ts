import { MEMBERSHIP_KEY, type MembershipStorage } from './membership';

/** Web: the site's data, as browsers have no secure storage (decision 0024). All tabs share it. */
export const membershipStorage: MembershipStorage = {
  // The pages are also rendered on the build computer, where nobody is a member.
  read: () => (typeof window === 'undefined' ? null : localStorage.getItem(MEMBERSHIP_KEY)),
  write: (text) => localStorage.setItem(MEMBERSHIP_KEY, text),
  remove: async () => localStorage.removeItem(MEMBERSHIP_KEY),
  watch(onChange) {
    // The key is null when all the site's data is cleared.
    const onStorage = ({ key }: StorageEvent) => {
      if (key === MEMBERSHIP_KEY || key === null) {
        onChange();
      }
    };
    // A page that was frozen gets no `storage` event for what it missed.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onChange();
      }
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  },
};
