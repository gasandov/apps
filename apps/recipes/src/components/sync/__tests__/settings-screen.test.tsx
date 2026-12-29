import { act, type PropsWithChildren } from 'react';

import type * as Settings from '@/app/(tabs)/settings';
import type { TakenLink } from '@/lib/sync/sync-link';

import { createTestRoot } from './react-root';

const mockPage: { taken?: TakenLink; storage: string; openCard?: () => void } = { storage: 'ok' };
const mockArrive = jest.fn();
const mockCard = jest.fn((_props: object) => null);

jest.mock('@/lib/sync/app-google-entry', () => ({ appGoogleEntry: { arrive: mockArrive } }));
jest.mock('@/lib/sync/sync-link', () => ({ takeLink: () => mockPage.taken }));
jest.mock('@/components/sync/sync-card', () => ({ SyncCard: mockCard }));
jest.mock('@/components/notice-bar', () => ({
  useSyncSection: (_isDrawn: boolean, goToCard: () => void) => void (mockPage.openCard = goToCard),
}));
jest.mock('@/store/store-provider', () => ({
  useAppStore: () => ({}),
  useStorageStatus: () => mockPage.storage,
}));
jest.mock('@/store/hooks', () => ({ useValue: () => false }));
jest.mock('@/hooks/use-chef-usage', () => ({
  useChefUsage: () => ({ state: { status: 'loading' } }),
}));
jest.mock('@/lib/focus-on', () => ({ focusOn: jest.fn() }));
jest.mock('@/lib/remember-color-scheme', () => ({ rememberColorScheme: jest.fn() }));

// All that draws.
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({ ScrollView: mockInside, View: mockInside }));
jest.mock('@/components/safe-area-view', () => ({ SafeAreaView: mockInside }));
jest.mock('@/components/recipes/choice-chips', () => ({ ChoiceChips: () => null }));
jest.mock('@/components/recipes/deleted-recipes-card', () => ({ DeletedRecipesCard: () => null }));
jest.mock('@/components/storage-card', () => ({ StorageCard: () => null }));
jest.mock('@/components/page-width', () => ({}));
jest.mock('@/components/ui/button', () => ({ Button: mockInside, ButtonText: () => null }));
jest.mock('@/components/ui/heading', () => ({ Heading: () => null }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: mockInside }));
jest.mock('@/components/ui/text', () => ({ Text: () => null }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));

const { default: SettingsScreen } = jest.requireActual<typeof Settings>('@/app/(tabs)/settings');

/** Opens Ajustes at the sync card, with what the address brought. */
async function open(taken: TakenLink | undefined, storage = 'ok') {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(mockPage, { taken, storage });
  const root = createTestRoot();
  await act(async () => root.render(<SettingsScreen />));
  await act(async () => mockPage.openCard?.());
  await act(async () => root.unmount());
}

beforeEach(() => {
  mockArrive.mockReset();
  mockCard.mockClear();
});

it.each<TakenLink>([
  { kind: 'google', grant: 'grant' },
  { kind: 'googleError', error: 'cancelled' },
])('goes on with what came back from Google: %j', async (taken) => {
  await open(taken);
  expect(mockArrive).toHaveBeenCalledTimes(1);
  expect(mockArrive).toHaveBeenCalledWith(taken);
  expect(mockCard).not.toHaveBeenCalledWith(
    expect.objectContaining({ link: expect.anything() }),
    undefined,
  );
});

it('uses no sign-in on a device that could not keep its place', async () => {
  await open({ kind: 'google', grant: 'grant' }, 'memoryOnly');
  expect(mockArrive).not.toHaveBeenCalled();
});

it('gives a code to the card, and nothing when there is nothing', async () => {
  await open({ kind: 'code', code: 'CODE' });
  expect(mockCard.mock.lastCall?.[0]).toMatchObject({ link: { code: 'CODE' } });
  await open(undefined);
  expect(mockCard.mock.lastCall?.[0]).toMatchObject({ link: undefined });
  expect(mockArrive).not.toHaveBeenCalled();
});
