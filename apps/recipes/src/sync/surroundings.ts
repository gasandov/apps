import { AppState } from 'react-native';

import { API_URL } from '@/lib/chef/config';
import type { KeyValueStorage } from '@/lib/chef/device-id';
import { deviceStorage } from '@/lib/chef/device-storage';

import { type SetTimer, setRealTimer } from './waits';

/** Everything outside the sync code that the connection needs, so that tests can fake it. */
export type Surroundings = Readonly<{
  /** Opens the sync socket. It may throw an error that has the ticket. */
  openSocket: (ticket: string) => WebSocket;
  isVisible: () => boolean;
  /** Calls back each time that `isVisible` may have changed. Returns a way to stop. */
  watchVisibility: (onChange: () => void) => () => void;
  /** False only if there is surely no network. */
  isOnline: () => boolean;
  /** Calls back when the network returns, where that is known. Returns a way to stop. */
  watchOnline: (onOnline: () => void) => () => void;
  /** Where the attempts of the day are counted. Never syncs. */
  storage: KeyValueStorage;
  /** This device's clock (ms), which may be wrong and may jump. */
  now: () => number;
  /** Time passed since some moment (ms). Doesn't jump, but may stop while the device sleeps. */
  monotonicNow: () => number;
  /** From 0 to 1. */
  random: () => number;
  setTimer: SetTimer;
}>;

/** The ticket goes unencrypted only to a local API, in development. */
export function socketUrl(apiUrl: string, ticket: string, isDevelopment: boolean): string {
  const scheme = isDevelopment && apiUrl.startsWith('http:') ? 'ws:' : 'wss:';
  return `${apiUrl.replace(/^https?:/, scheme)}/sync/ws?ticket=${encodeURIComponent(ticket)}`;
}

/** The real ones, on phones and web. */
export const appSurroundings: Surroundings = {
  openSocket: (ticket) => new WebSocket(socketUrl(API_URL, ticket, __DEV__)),
  // On iOS, `inactive` is a moment under a call or the app switcher: still in view.
  isVisible: () => AppState.currentState !== 'background',
  watchVisibility(onChange) {
    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  },
  // Only browsers say it. Phones would need one more library, and find out by trying.
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  watchOnline(onOnline) {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return () => undefined;
    }
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  },
  storage: deviceStorage,
  now: Date.now,
  monotonicNow: () => performance.now(),
  random: Math.random,
  setTimer: setRealTimer,
};
