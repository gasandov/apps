import { act, type PropsWithChildren, type Ref } from 'react';
import type { LayoutChangeEvent } from 'react-native';

import type * as MenuScreen from '@/app/(tabs)/menu';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { dayIndexOf, weekStartOf } from '@/lib/week';
import { type AppStore, createAppStore } from '@/store/create-store';
import { TinyBaseProvider } from '@/store/hooks';
import { addDish } from '@/store/menus';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockNow: { store?: AppStore; today: Date } = { today: new Date(2026, 11, 31) }; // A Thursday.
/** The `onLayout` of the seven days and then of what holds them, as last drawn. */
const mockLayouts = new Map<string, (event: LayoutChangeEvent) => void>();
let mockSelectDay: ((day: number) => void) | undefined;
const mockScrollTo = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

type Layout = PropsWithChildren<{ onLayout?: (event: LayoutChangeEvent) => void }>;
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 400 }),
  ScrollView({ children, ref }: PropsWithChildren<{ ref?: Ref<object> }>) {
    const react = jest.requireActual('react');
    react.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }), []);
    return children;
  },
  View({ children, onLayout }: Layout) {
    const react = jest.requireActual('react');
    const viewId = react.useId();
    react.useEffect(() => {
      if (onLayout) mockLayouts.set(viewId, onLayout); // Children first.
    });
    return children;
  },
}));
jest.mock('@/components/confirm-dialog', () => ({ ConfirmDialog: mockNothing }));
jest.mock('@/components/chef/chef-menu-sheet', () => ({ ChefMenuSheet: mockNothing }));
jest.mock('@/components/menu/random-menu-sheet', () => ({ RandomMenuSheet: mockNothing }));
jest.mock('@/components/menu/day-card', () => ({ DayCard: mockNothing }));
jest.mock('@/components/menu/week-strip', () => ({
  WeekStrip({ onSelectDay }: Readonly<{ onSelectDay: (day: number) => void }>) {
    mockSelectDay = onSelectDay;
    return null;
  },
}));
jest.mock('@/components/menu/week-switcher', () => ({ WeekSwitcher: mockNothing }));
jest.mock('@/components/icon', () => ({ Icon: mockNothing }));
jest.mock('@/components/safe-area-view', () => ({ SafeAreaView: mockInside }));
jest.mock('@/components/ui/button', () => ({ Button: mockNothing, ButtonText: mockNothing }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockNothing }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/hooks/use-today', () => ({ useToday: () => mockNow.today }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/store/store-provider', () => ({ useAppStore: () => mockNow.store }));

// Not a normal import, which would run before what the mocks above use.
const { default: Menu } = jest.requireActual<typeof MenuScreen>('@/app/(tabs)/menu');

const DAYS_TOP = 200;
const DAY_HEIGHT = 100;
let root: ReturnType<typeof createTestRoot>;

async function open({ withDish }: Readonly<{ withDish: boolean }>) {
  const store = createAppStore();
  mockNow.store = store;
  if (withDish) {
    const deps = testDeps();
    const recipeId = addRecipe(store, pastaInput(), deps);
    const weekStart = weekStartOf(mockNow.today);
    const place = { day: 0, meal: 'lunch', course: 'main', servings: 4, days: 1 } as const;
    addDish(store, { ...place, weekStart, recipeId }, deps);
  }
  await act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <Menu />
      </TinyBaseProvider>,
    ),
  );
}

/** The screen says where each thing is, in the same moment, the days or their place first. */
function layOut(first: 'days' | 'place' = 'days') {
  const events = [...mockLayouts.values()].map((onLayout, index) => {
    const y = index === 7 ? DAYS_TOP : index * DAY_HEIGHT;
    const event = { nativeEvent: { layout: { x: 0, y, width: 0, height: 0 } } };
    return () => onLayout(event as LayoutChangeEvent); // All that the screen reads.
  });
  if (first === 'place') events.reverse();
  return act(async () => events.forEach((send) => send()));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockScrollTo.mockClear();
  mockLayouts.clear();
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

const today = dayIndexOf(weekStartOf(mockNow.today), mockNow.today) ?? 0;
const TODAY = { y: DAYS_TOP + today * DAY_HEIGHT, animated: false };

it.each(['days', 'place'] as const)('starts at today, with the %s first', async (first) => {
  await open({ withDish: true });
  await layOut(first);
  expect(mockScrollTo).toHaveBeenLastCalledWith(TODAY);
});

it('stays where the person left it when something changes its place later', async () => {
  await open({ withDish: true });
  await layOut();
  mockScrollTo.mockClear();
  await layOut();
  expect(mockScrollTo).not.toHaveBeenCalled();
});

it('stays at the top in an empty week, also once it has a dish', async () => {
  await open({ withDish: false });
  await layOut();
  await act(async () => {
    const { store } = mockNow;
    if (!store) return;
    const recipeId = addRecipe(store, pastaInput(), testDeps());
    const weekStart = weekStartOf(mockNow.today);
    const place = { day: 0, meal: 'lunch', course: 'main', servings: 4, days: 1 } as const;
    addDish(store, { ...place, weekStart, recipeId });
  });
  await layOut();
  expect(mockScrollTo).not.toHaveBeenCalled();
});

it('goes to the day that is pressed', async () => {
  await open({ withDish: true });
  await layOut();
  await act(async () => mockSelectDay?.(5));
  expect(mockScrollTo).toHaveBeenLastCalledWith({ y: DAYS_TOP + 5 * DAY_HEIGHT, animated: true });
});
