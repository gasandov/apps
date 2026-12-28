import { act, type PropsWithChildren, type ReactNode } from 'react';

import type * as Bar from '@/components/notice-bar';
import type { SyncNotices } from '@/components/sync/app-sync';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';

const mockRouter = { dismissTo: jest.fn(), setParams: jest.fn() };
const mockPlace: { path: string; section?: string; isFocused: boolean } = {
  path: '/',
  isFocused: false,
};
const mockNotices: { now: SyncNotices } = {
  now: { lost: { recipes: [], dismiss: jest.fn(), forget: jest.fn() }, dismissProblem: jest.fn() },
};
/** What is on screen: the texts, and the buttons by name. */
const mockScreen = { texts: [] as string[], buttons: new Map<string, () => void>() };
/** The same, but only of what scrolls. */
const mockScrolling: { content?: ReactNode } = {};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  usePathname: () => mockPlace.path,
  useIsFocused: () => mockPlace.isFocused,
  useLocalSearchParams: () => ({ section: mockPlace.section }),
}));
jest.mock('@/components/sync/app-sync', () => ({
  useSyncNotices: () => mockNotices.now,
  useLostRecipes: () => mockNotices.now.lost,
}));
jest.mock('@/store/store-provider', () => ({
  useStorageStatus: () => 'ok',
  useAppStore: () => ({}),
  useDeviceStorage: () => ({}),
}));
jest.mock('@/store/hooks', () => ({ useRecipes: () => ({}), useValue: () => true }));
jest.mock('@/hooks/use-space-use', () => ({ useSpaceUse: () => undefined }));
jest.mock('@/hooks/use-keyboard-shown', () => ({ useKeyboardShown: () => false }));
jest.mock('@/hooks/use-membership', () => ({ useMembership: () => ({ status: 'member' }) }));
jest.mock('@/lib/uuid', () => ({}));
jest.mock('@/lib/device-space', () => ({}));
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: mockInside,
  ScrollView({ children }: PropsWithChildren) {
    mockScrolling.content = children;
    return children;
  },
  useWindowDimensions: () => ({ height: 568 }),
  AccessibilityInfo: {},
}));
jest.mock('@/components/icon', () => ({ Icon: () => null }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/text', () => ({
  Text({ children }: Readonly<{ children: string }>) {
    mockScreen.texts.push(children);
    return null;
  },
}));
jest.mock('@/components/ui/button', () => ({
  Button({ children, onPress }: Readonly<{ children: ReactNode; onPress: () => void }>) {
    const label = (children as { props: { children: string } }).props.children; // The text.
    mockScreen.buttons.set(label, onPress);
    return null;
  },
  ButtonText: () => null,
}));

// Not a normal import, which would run before what the mocks above use.
const { NoticeBar, useSyncSection } = jest.requireActual<typeof Bar>('@/components/notice-bar');

const PROBLEM = { kind: 'wrongClock', key: 'wrongClock' } as const;
const TITLE = es.sync.status.waiting.wrongClock.title;
const goToCard = jest.fn();
/** In the place of the screen of Ajustes. */
function Settings({ isDrawn }: Readonly<{ isDrawn: boolean }>) {
  useSyncSection(isDrawn, goToCard);
  return null;
}

let root: ReturnType<typeof createTestRoot>;
async function draw({ isDrawn = true } = {}) {
  mockScreen.texts = [];
  mockScreen.buttons.clear();
  await act(async () =>
    root.render(
      <>
        <Settings isDrawn={isDrawn} />
        <NoticeBar />
      </>,
    ),
  );
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.clearAllMocks();
  Object.assign(mockPlace, { path: '/', section: undefined, isFocused: false });
  mockNotices.now = { ...mockNotices.now, problem: PROBLEM };
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

it('goes away once the problem is solved', async () => {
  await draw();
  expect(mockScreen.texts).toContain(TITLE);
  mockNotices.now = { ...mockNotices.now, problem: undefined };
  await draw();
  expect(mockScreen.texts).toEqual([]);
});

it('is dismissed by opening Ajustes only once it is open', async () => {
  const { dismissProblem } = mockNotices.now;
  await draw();
  mockScreen.buttons.get(es.sync.notices.open)?.();
  expect(mockRouter.dismissTo).toHaveBeenCalledWith({
    pathname: '/settings',
    params: { section: 'sync' },
  });
  await draw(); // A form with changes may have stopped it.
  expect(dismissProblem).not.toHaveBeenCalled();
  expect(mockScreen.texts).toContain(TITLE);

  Object.assign(mockPlace, { path: '/settings', section: 'sync', isFocused: true });
  await draw({ isDrawn: false });
  expect(goToCard).not.toHaveBeenCalled();
  await draw();
  await draw();
  expect(goToCard).toHaveBeenCalledTimes(1);
  expect(dismissProblem).toHaveBeenCalledTimes(1);
  expect(mockRouter.setParams).toHaveBeenCalledWith({ section: undefined });
});

it('stays if the person opens Ajustes in another way', async () => {
  Object.assign(mockPlace, { path: '/settings', isFocused: true });
  await draw();
  expect(goToCard).not.toHaveBeenCalled();
  expect(mockNotices.now.dismissProblem).not.toHaveBeenCalled();
});

it('keeps its buttons out of what scrolls', async () => {
  await draw();
  expect([...mockScreen.buttons.keys()]).toEqual([es.sync.notices.open, es.deviceStorage.dismiss]);
  mockScreen.texts = [];
  mockScreen.buttons.clear();
  await act(async () => root.render(mockScrolling.content));
  expect(mockScreen.texts).toContain(TITLE);
  expect(mockScreen.buttons.size).toBe(0);
});
