import { SIGN_IN_KEY } from '../google-sign-in';

const mockEnter = jest.fn(async () => ({ entered: true }));
jest.mock('../app-membership', () => ({ appMembership: { enterWithGoogle: mockEnter } }));
jest.mock('@/sync/online', () => ({ isOnline: () => true }));
jest.mock('@/lib/chef/config', () => ({ API_URL: 'https://api.test' }));

function createStorage() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

/** The page of a tab. The secret of a sign-in must be only of this one. */
function openPage() {
  const page = {
    localStorage: createStorage(),
    sessionStorage: createStorage(),
    location: { assign: jest.fn() },
    stop: jest.fn(),
    listeners: new Map<string, (event: object) => void>(),
    addEventListener: (event: string, listener: () => void) =>
      void page.listeners.set(event, listener),
    removeEventListener: (event: string) => void page.listeners.delete(event),
  };
  const { localStorage, sessionStorage } = page;
  Object.assign(globalThis, { window: page, localStorage, sessionStorage });
  return page;
}
const { appGoogleEntry } =
  jest.requireActual<typeof import('../app-google-entry')>('../app-google-entry');

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  appGoogleEntry.cancel();
  jest.useRealTimers();
});

it('keeps the secret only in this tab, and uses it on the way back', async () => {
  const page = openPage();
  await appGoogleEntry.leave(async () => true);
  expect([...page.sessionStorage.kept.keys()]).toEqual([SIGN_IN_KEY]);
  expect(page.localStorage.kept.size).toBe(0);
  expect(page.location.assign).toHaveBeenCalledWith(
    expect.stringMatching(/^https:\/\/api\.test\/auth\/start\?/),
  );
  appGoogleEntry.reset();
  await appGoogleEntry.arrive({ kind: 'google', grant: 'a'.repeat(64) });
  expect(mockEnter).toHaveBeenCalledTimes(1);
  expect(page.sessionStorage.kept.size).toBe(0);
});

it('stays on the page when the person cancels', async () => {
  const page = openPage();
  await appGoogleEntry.leave(async () => true);
  appGoogleEntry.cancel();
  expect(page.stop).toHaveBeenCalledTimes(1);
  expect(page.sessionStorage.kept.size).toBe(0);
});

it('notices only a page that the browser kept as it was', async () => {
  const page = openPage();
  await appGoogleEntry.leave(async () => true);
  page.listeners.get('pageshow')?.({ persisted: false });
  expect(appGoogleEntry.getState()).toEqual({ status: 'leaving' });
  page.listeners.get('pageshow')?.({ persisted: true });
  expect(appGoogleEntry.getState()).toEqual({ status: 'idle', problem: 'noAnswer' });
  expect(page.listeners.size).toBe(0);
});
