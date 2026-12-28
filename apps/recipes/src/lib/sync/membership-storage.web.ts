import type { MembershipStorage } from './membership';

/** Web: the site's data, as browsers have no secure storage (decision 0024). All tabs share it. */
export const membershipStorage: MembershipStorage = {
  // The pages are also rendered on the build computer, where nobody is a member.
  getItem: (key) => (typeof window === 'undefined' ? null : localStorage.getItem(key)),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: async (key) => localStorage.removeItem(key),
  watch(watchedKey, onChange) {
    // The key is null when all the site's data is cleared.
    const onStorage = ({ key }: StorageEvent) => {
      if (key === watchedKey || key === null) {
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
