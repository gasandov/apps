import { act, type ComponentProps, type PropsWithChildren, type ReactNode } from 'react';

import type * as DishScreen from '@/app/menu/dish/[id]';
import type { DishForm } from '@/components/menu/dish-form';
import type { ConfirmDialog } from '@/components/confirm-dialog';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { weekStartOf } from '@/lib/week';
import { type AppStore, createAppStore } from '@/store/create-store';
import { TinyBaseProvider } from '@/store/hooks';
import { addDish } from '@/store/menus';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockNow: { store?: AppStore; id?: string } = {};
const mockButtons = new Map<string, () => void>();
const mockScreen: {
  dialog?: ComponentProps<typeof ConfirmDialog>;
  form?: ComponentProps<typeof DishForm>;
} = {};
const mockGoBack = jest.fn();
const mockNotice = jest.fn();
const mockTexts: ReactNode[] = [];
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-router', () => ({
  Link: mockNothing,
  Stack: { Screen: mockNothing },
  useLocalSearchParams: () => ({ id: mockNow.id }),
}));
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, ScrollView: mockInside }));
jest.mock('@/components/ui/button', () => ({
  Button({ children, onPress }: Readonly<{ children: ReactNode; onPress: () => void }>) {
    const label = (children as { props: { children: string } }).props.children; // The text.
    mockButtons.set(label, onPress);
    return null;
  },
  ButtonText: mockNothing,
}));
jest.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog(props: ComponentProps<typeof ConfirmDialog>) {
    mockScreen.dialog = props;
    return null;
  },
}));
jest.mock('@/components/menu/dish-form', () => ({
  DishForm(props: ComponentProps<typeof DishForm>) {
    mockScreen.form = props;
    return null;
  },
}));
jest.mock('@/components/menu/menu-notice', () => ({
  MenuNotice() {
    mockNotice();
    return null;
  },
}));
jest.mock('@/components/menu/recipe-thumbnail', () => ({ RecipeThumbnail: mockNothing }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockNothing }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/text', () => ({
  Text({ children }: PropsWithChildren) {
    mockTexts.push(children);
    return null;
  },
}));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/hooks/use-go-back', () => ({ useGoBack: () => mockGoBack }));
jest.mock('@/hooks/use-today', () => ({ useToday: () => new Date() }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/store/store-provider', () => ({ useAppStore: () => mockNow.store }));

// Not a normal import, which would run before what the mocks above use.
const { default: Dish } = jest.requireActual<typeof DishScreen>('@/app/menu/dish/[id]');

let root: ReturnType<typeof createTestRoot>;
let store: AppStore;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockButtons.clear();
  mockGoBack.mockClear();
  mockNotice.mockClear();
  mockTexts.length = 0;
  store = createAppStore();
  mockNow.store = store;
  const deps = testDeps();
  const recipeId = addRecipe(store, pastaInput(), deps);
  const weekStart = weekStartOf(new Date());
  const place = { day: 0, meal: 'lunch', course: 'main', servings: 4, days: 1 } as const;
  mockNow.id = addDish(store, { ...place, weekStart, recipeId }, deps);
  root = createTestRoot();
  await act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <Dish />
      </TinyBaseProvider>,
    ),
  );
});
afterEach(() => act(async () => root.unmount()));

const dishes = () => Object.values(store.getTable('menuItems'));
const pressSave = () => mockButtons.get(es.dishForm.save)?.();
const moveToDinner = () =>
  act(async () => {
    const { value, onChange } = mockScreen.form ?? {};
    if (value) onChange?.({ ...value, meal: 'dinner' });
  });

it('saves and goes back once if it is pressed twice in the same moment', async () => {
  await moveToDinner();
  await act(async () => {
    pressSave();
    pressSave();
  });
  expect(dishes()).toMatchObject([{ meal: 'dinner' }]);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('removes it without saying that it is not there while it closes', async () => {
  await act(async () => mockScreen.dialog?.onConfirm());
  expect(dishes()).toEqual([]);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(mockNotice).not.toHaveBeenCalled();
});

it.each([
  ['saved', 'setPartialRow', () => pressSave()],
  ['removed', 'delRow', () => mockScreen.dialog?.onConfirm()],
] as const)(
  'stays and says so if it can not be %s, and can try again',
  async (_, method, change) => {
    await moveToDinner();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = jest.spyOn(store, method).mockImplementation(() => {
      throw new Error('No');
    });
    await act(async () => change());
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockTexts).toContain(es.dishForm.changeFailed);
    expect(mockScreen.form?.value.meal).toBe('dinner');
    expect(error).toHaveBeenCalledTimes(1);

    failing.mockRestore();
    error.mockRestore();
    await act(async () => change());
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  },
);
