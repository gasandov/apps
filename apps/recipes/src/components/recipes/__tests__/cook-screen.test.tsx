import { act, type ComponentProps, type PropsWithChildren, type Ref } from 'react';
import type { LayoutChangeEvent } from 'react-native';

import type * as CookScreen from '@/app/recipes/cook';
import type { TextField } from '@/components/fields/text-field';
import type { Pager } from '@/components/pager';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { type AppStore, createAppStore } from '@/store/create-store';
import { TinyBaseProvider } from '@/store/hooks';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockNow: { store?: AppStore } = {};
const mockScreen: {
  pager?: ComponentProps<typeof Pager>;
  fields: Map<string, ComponentProps<typeof TextField>>;
  layOut?: (event: LayoutChangeEvent) => void;
} = { fields: new Map() };
const mockScrollTo = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

type Layout = PropsWithChildren<{ onLayout?: (event: LayoutChangeEvent) => void }>;
jest.mock('expo-router', () => ({ Link: mockNothing }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  ScrollView({ children, ref }: PropsWithChildren<{ ref?: Ref<object> }>) {
    const react = jest.requireActual('react');
    react.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }), []);
    return children;
  },
  View({ children, onLayout }: Layout) {
    if (onLayout) mockScreen.layOut = onLayout;
    return children;
  },
}));
jest.mock('@/components/pager', () => ({
  Pager(props: ComponentProps<typeof Pager>) {
    mockScreen.pager = props;
    return null;
  },
}));
jest.mock('@/components/fields/text-field', () => ({
  TextField(props: ComponentProps<typeof TextField>) {
    mockScreen.fields.set(props['aria-label'], props);
    return null;
  },
}));
jest.mock('@/components/fields/field-button', () => ({ FieldButton: mockNothing }));
jest.mock('@/components/menu/recipe-thumbnail', () => ({ RecipeThumbnail: mockNothing }));
jest.mock('@/components/ui/button', () => ({ Button: mockNothing, ButtonText: mockNothing }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: mockInside }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/hooks/use-chef-cook', () => ({ useChefCook: () => ({ reset: () => undefined }) }));
jest.mock('@/lib/uuid', () => ({}));
jest.mock('@/store/store-provider', () => ({ useAppStore: () => mockNow.store }));

// Not a normal import, which would run before what the mocks above use.
const { default: Cook } = jest.requireActual<typeof CookScreen>('@/app/recipes/cook');

it('goes to the start of the results on changing the page, and not on changing them', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const store = createAppStore();
  mockNow.store = store;
  const deps = testDeps();
  for (let recipe = 0; recipe < 25; recipe++) addRecipe(store, pastaInput(), deps);
  const root = createTestRoot();
  await act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <Cook />
      </TinyBaseProvider>,
    ),
  );
  const layOut = (y: number, height: number) =>
    act(async () => {
      const event = { nativeEvent: { layout: { x: 0, y, width: 0, height } } };
      mockScreen.layOut?.(event as LayoutChangeEvent); // All that the screen reads.
    });
  const add = async (name: string) => {
    const field = () => mockScreen.fields.get(es.cookWith.inputLabel);
    await act(async () => field()?.onChangeText?.(name));
    await act(async () => void Reflect.apply(field()?.onSubmitEditing ?? mockNothing, null, []));
  };

  await add('pasta');
  await layOut(16, 300);
  expect(mockScrollTo).not.toHaveBeenCalled();

  await act(async () => mockScreen.pager?.onChange(2));
  expect(mockScreen.pager?.page).toBe(2);
  expect(mockScrollTo.mock.calls).toEqual([[{ y: 316, animated: false }]]);

  await add('sal'); // Back to the first page, but the person is typing above.
  expect(mockScreen.pager?.page).toBe(1);
  await layOut(16, 350);
  expect(mockScrollTo).toHaveBeenCalledTimes(1);

  await act(async () => mockScreen.pager?.onChange(2));
  await act(async () => mockScreen.pager?.onChange(1));
  expect(mockScrollTo.mock.calls.slice(1)).toEqual(Array(2).fill([{ y: 366, animated: false }]));
  await act(async () => root.unmount());
});
