import { act, type ComponentProps, type PropsWithChildren, type ReactNode } from 'react';

import type * as AddScreen from '@/app/menu/add';
import type { DishForm } from '@/components/menu/dish-form';
import type { RecipePicker } from '@/components/menu/recipe-picker';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { type AppStore, createAppStore } from '@/store/create-store';
import { TinyBaseProvider } from '@/store/hooks';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockNow: { store?: AppStore } = {};
const mockButtons = new Map<string, () => void>();
const mockScreen: {
  picker?: ComponentProps<typeof RecipePicker>;
  form?: ComponentProps<typeof DishForm>;
} = {};
const mockGoBack = jest.fn();
const mockTexts: ReactNode[] = [];
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-router', () => ({
  Stack: { Screen: mockNothing },
  useLocalSearchParams: () => ({}),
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
jest.mock('@/components/menu/recipe-picker', () => ({
  RecipePicker(props: ComponentProps<typeof RecipePicker>) {
    mockScreen.picker = props;
    return null;
  },
}));
jest.mock('@/components/menu/dish-form', () => ({
  DishForm(props: ComponentProps<typeof DishForm>) {
    mockScreen.form = props;
    return null;
  },
}));
jest.mock('@/components/menu/menu-notice', () => ({ MenuNotice: mockNothing }));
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
const { default: AddDish } = jest.requireActual<typeof AddScreen>('@/app/menu/add');

let root: ReturnType<typeof createTestRoot>;
let store: AppStore;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockButtons.clear();
  mockGoBack.mockClear();
  mockTexts.length = 0;
  store = createAppStore();
  mockNow.store = store;
  const recipeId = addRecipe(store, pastaInput(), testDeps());
  root = createTestRoot();
  await act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <AddDish />
      </TinyBaseProvider>,
    ),
  );
  await act(async () => mockScreen.picker?.onPick(recipeId));
});
afterEach(() => act(async () => root.unmount()));

const pressAdd = () => mockButtons.get(es.dishForm.add)?.();

it('adds the dish once if it is pressed twice in the same moment', async () => {
  await act(async () => {
    pressAdd();
    pressAdd();
  });
  expect(store.getRowIds('menuItems')).toHaveLength(1);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('adds nothing else while the screen closes, also in another place', async () => {
  await act(async () => pressAdd());
  await act(async () => {
    const { value, onChange } = mockScreen.form ?? {};
    if (value) onChange?.({ ...value, meal: 'dinner' });
  });
  await act(async () => pressAdd());
  expect(Object.values(store.getTable('menuItems'))).toMatchObject([{ meal: 'lunch' }]);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('says so if it can not be added, stays, and can try again', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const setRow = jest.spyOn(store, 'setRow').mockImplementation(() => {
    throw new Error('No');
  });
  await act(async () => pressAdd());
  expect(mockTexts).toContain(es.dishForm.addFailed);
  expect(error).toHaveBeenCalledTimes(1);
  expect(mockGoBack).not.toHaveBeenCalled();

  setRow.mockRestore();
  error.mockRestore();
  await act(async () => pressAdd());
  expect(store.getRowIds('menuItems')).toHaveLength(1);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('goes back if the dish was added although something failed after it', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const listener = store.addTableListener('menuItems', () => {
    throw new Error('No');
  });
  await act(async () => pressAdd());
  store.delListener(listener);
  expect(error).toHaveBeenCalledTimes(1);
  error.mockRestore();
  expect(store.getRowIds('menuItems')).toHaveLength(1);
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});
