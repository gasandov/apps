import { act, type PropsWithChildren } from 'react';

import type * as Layout from '@/app/_layout';
import type * as AppSync from '@/components/sync/app-sync';
import { MEMBERSHIP_KEY } from '@/lib/sync/membership';
import { FIRST_SYNC_KEY } from '@/lib/sync/sync-access';
import type { AppConnectionOptions } from '@/sync/app-connection';
import { loadSyncCode } from '@/sync/load-sync-code';

import { createTestRoot } from './react-root';

/** What was read, in order. Its name lets the mocks below use it. */
const mockReads: string[] = [];
const mockKept = new Map<string, string>();
const mockWatch = jest.fn(() => () => undefined);

jest.mock('@/lib/chef/device-storage', () => ({
  deviceStorage: {
    getItem(key: string) {
      mockReads.push(key);
      return null;
    },
    setItem: () => undefined,
  },
}));
jest.mock('@/lib/sync/membership-storage', () => ({
  membershipStorage: { getItem: (key: string) => mockKept.get(key) ?? null, watch: mockWatch },
}));
jest.mock('@/store/persister', () => ({
  createStorageBackend: () => ({
    load: async () => void mockReads.push('recipes'),
    save: async () => undefined,
    close: () => undefined,
  }),
}));
jest.mock('@/sync/load-sync-code', () => ({ loadSyncCode: jest.fn() }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/lib/photo-storage', () => ({ removePhoto: jest.fn() }));

// All that draws. What is left is the order in which things start, and who gets what.
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('@/global.css', () => ({}), { virtual: true });
jest.mock('@expo-google-fonts/dm-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: async () => true,
  hideAsync: async () => undefined,
}));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: mockInside }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaListener: mockInside }));
jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: 'light' }), Uniwind: {} }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({}));
jest.mock('@/components/icon', () => ({ ICON_FONTS: {} }));
jest.mock('@/components/chef/turnstile-host', () => ({ TurnstileHost: () => null }));
jest.mock('@/components/loading-screen', () => ({ LoadingScreen: () => null }));
jest.mock('@/components/navigation/screen-header', () => ({}));
jest.mock('@/components/navigation/tab-bar', () => ({}));
jest.mock('@/components/storage-banner', () => ({}));
jest.mock('@/components/ui/gluestack-ui-provider', () => ({ GluestackUIProvider: mockInside }));
jest.mock('@/components/recipes/add/add-recipe-provider', () => ({
  AddRecipeProvider: () => <MockScreens />,
}));

// Not normal imports, which would run before what the mocks above use.
const { default: RootLayout } = jest.requireActual<typeof Layout>('@/app/_layout');
const { useLostRecipes } = jest.requireActual<typeof AppSync>('@/components/sync/app-sync');

/** What the screens get, each time. */
const seen: AppSync.LostRecipes[] = [];
const note = (now: AppSync.LostRecipes) => void seen.push(now);
/** In the place of all the screens. */
function MockScreens() {
  note(useLostRecipes());
  return null;
}

let root: ReturnType<typeof createTestRoot>;
const open = () => act(async () => root.render(<RootLayout />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false });
  mockKept.clear();
  jest.mocked(loadSyncCode).mockReset();
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

// First: the mark is read when the layout is imported, once.
it('reads the mark of the first sync before the recipes, and nothing else of sync', async () => {
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  await open();
  expect(mockReads).toEqual([FIRST_SYNC_KEY, 'recipes']);
  expect(loadSyncCode).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it('connects a device that is in a space, and keeps the recipes lost until seen', async () => {
  const connect = jest.fn((_options: AppConnectionOptions) => ({
    getState: () => ({ status: 'connecting' }) as const,
    watch: () => () => undefined,
    retry: () => undefined,
    stop: () => undefined,
  }));
  jest.mocked(loadSyncCode).mockResolvedValue(connect);
  mockKept.set(MEMBERSHIP_KEY, JSON.stringify({ id: 'one', code: 'A', token: 'secret' }));
  await open();
  expect(connect).toHaveBeenCalledTimes(1);
  const tell = connect.mock.calls[0]?.[0].onRecipesLost;
  await act(async () => tell?.([{ id: 'a', title: 'Sopa' }]));
  await act(async () => tell?.([{ id: 'b', title: 'Flan' }]));
  expect(seen.at(-1)?.recipes.map(({ title }) => title)).toEqual(['Sopa', 'Flan']);
  await act(async () => seen.at(-1)?.dismiss());
  expect(seen.at(-1)?.recipes).toEqual([]);
  expect(connect).toHaveBeenCalledTimes(1);
});
