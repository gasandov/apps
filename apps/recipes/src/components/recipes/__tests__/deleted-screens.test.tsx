import { act, type ComponentProps, type PropsWithChildren, type Ref } from 'react';

import type * as EditScreen from '@/app/recipes/edit/[id]';
import type * as NewScreen from '@/app/recipes/new';
import type * as DetailScreen from '@/app/recipes/[id]';
import type * as DeletedScreen from '@/app/recipes/deleted';
import type { ConfirmDialog } from '@/components/confirm-dialog';
import type { DeletedRecipeRow } from '@/components/recipes/deleted-recipe-row';
import type { RecipeForm } from '@/components/recipes/recipe-form';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { type AppStore, createAppStore } from '@/store/create-store';
import { daysLeft } from '@/store/deletion-clock';
import { TinyBaseProvider } from '@/store/hooks';
import { isRecentlyDeleted, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockNow: { store?: AppStore; id: string; merge: jest.Mock } = { id: '', merge: jest.fn() };
/** What is on screen: the props of what matters, and the texts. */
const mockScreen: {
  dialog?: ComponentProps<typeof ConfirmDialog>;
  form?: ComponentProps<typeof RecipeForm>;
  rows: ComponentProps<typeof DeletedRecipeRow>[];
  texts: unknown[];
} = { rows: [], texts: [] };
const mockFocusOn = jest.fn();
const mockGoBack = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-router', () => ({
  Stack: { Screen: mockNothing },
  Link: mockNothing,
  useRouter: () => ({}),
  useLocalSearchParams: () => ({ id: mockNow.id }),
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  ScrollView: mockInside,
  View({ children, ref }: PropsWithChildren<{ ref?: Ref<object> }>) {
    jest.requireActual('react').useImperativeHandle(ref, () => ({ isView: true }), []);
    return children;
  },
}));
jest.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog(props: ComponentProps<typeof ConfirmDialog>) {
    mockScreen.dialog = props;
    return null;
  },
}));
jest.mock('@/components/recipes/recipe-form', () => ({
  RecipeForm(props: ComponentProps<typeof RecipeForm>) {
    mockScreen.form = props;
    return null;
  },
}));
jest.mock('@/components/recipes/deleted-recipe-row', () => ({
  DeletedRecipeRow(props: ComponentProps<typeof DeletedRecipeRow>) {
    mockScreen.rows.push(props);
    return null;
  },
}));
jest.mock('@/components/ui/text', () => ({
  Text({ children }: PropsWithChildren) {
    mockScreen.texts.push(children);
    return null;
  },
}));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockNothing }));
jest.mock('@/components/icon', () => ({ Icon: mockNothing }));
jest.mock('@/components/chef/recipe-chat-sheet', () => ({ RecipeChatSheet: mockNothing }));
jest.mock('@/components/navigation/header-icon-button', () => ({ HeaderIconButton: mockNothing }));
jest.mock('@/components/recipes/favorite-button', () => ({ FavoriteButton: mockNothing }));
jest.mock('@/components/recipes/previous-photos-link', () => ({ PreviousPhotosLink: mockNothing }));
jest.mock('@/components/recipes/recipe-photo', () => ({ RecipePhoto: mockNothing }));
jest.mock('@/components/recipes/servings-stepper', () => ({ ServingsStepper: mockNothing }));
jest.mock('@/components/sync/app-sync', () => ({ useLostRecipes: () => ({ forget: jest.fn() }) }));
jest.mock('@/hooks/use-go-back', () => ({ useGoBack: () => mockGoBack }));
jest.mock('@/hooks/use-membership', () => ({ useMembership: () => ({ status: 'none' }) }));
jest.mock('@/hooks/use-photo-source', () => ({ usePhotoSource: () => undefined }));
jest.mock('@/hooks/use-recipe-chat', () => ({ forgetRecipeChat: jest.fn() }));
jest.mock('@/hooks/use-remove-photo', () => ({ useRemovePhoto: () => jest.fn() }));
jest.mock('@/hooks/use-today', () => ({ useToday: () => new Date() }));
jest.mock('@/lib/focus-on', () => ({ focusOn: (element: unknown) => mockFocusOn(element) }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/store/store-provider', () => ({
  useAppStore: () => mockNow.store,
  useDeviceStorage: () => ({ merge: mockNow.merge, save: async () => true }),
}));

// Not normal imports, which would run before what the mocks above use.
const { default: Edit } = jest.requireActual<typeof EditScreen>('@/app/recipes/edit/[id]');
const { default: New } = jest.requireActual<typeof NewScreen>('@/app/recipes/new');
const { default: Detail } = jest.requireActual<typeof DetailScreen>('@/app/recipes/[id]');
const { default: Deleted } = jest.requireActual<typeof DeletedScreen>('@/app/recipes/deleted');

let root: ReturnType<typeof createTestRoot>;
let store: AppStore;
let id: string;
let deps: ReturnType<typeof testDeps>;
const open = (Screen: () => React.ReactNode) =>
  act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <Screen />
      </TinyBaseProvider>,
    ),
  );
/** Does something, and keeps only what is drawn after it. */
async function press(action?: () => void) {
  Object.assign(mockScreen, { rows: [], texts: [] });
  mockFocusOn.mockClear();
  await act(async () => action?.());
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(mockScreen, { dialog: undefined, form: undefined, rows: [], texts: [] });
  mockFocusOn.mockClear();
  mockGoBack.mockClear();
  store = createAppStore();
  deps = testDeps();
  id = addRecipe(store, pastaInput({ title: 'Mole', photoUri: 'photo:a' }), deps);
  Object.assign(mockNow, { store, id, merge: jest.fn(async (merge: () => unknown) => merge()) });
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

it('deleting from the recipe only marks it, with all that it has', async () => {
  await open(Detail);
  const before = store.getTables();
  await press(mockScreen.dialog?.onConfirm);
  expect(isRecentlyDeleted(store, id)).toBe(true);
  store.setCell('recipes', id, 'deletedAt', null);
  expect(store.getTables()).toEqual(before);
});

it('deleting twice in the same moment goes back only one screen', async () => {
  await open(Detail);
  await press(() => {
    mockScreen.dialog?.onConfirm();
    mockScreen.dialog?.onConfirm();
  });
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(isRecentlyDeleted(store, id)).toBe(true);
});

it('editing a recipe that is recently deleted finds it deleted, until it is recovered', async () => {
  await open(Edit);
  expect(mockScreen.form?.editing?.isDeleted()).toBe(false);
  moveToRecentlyDeleted(store, id);
  expect(mockScreen.form?.editing?.isDeleted()).toBe(true);
  recoverRecipe(store, id);
  expect(mockScreen.form?.editing?.isDeleted()).toBe(false);
});

it.each([
  ['a new recipe', New, () => mockScreen.form?.onSave],
  ['a deleted one, as new', Edit, () => mockScreen.form?.editing?.onSaveAsNew],
])('saving %s again after an error leaves only one', async (_, Screen, save) => {
  await open(Screen);
  const failing = store.addTableListener('recipes', () => {
    throw new Error('No');
  });
  expect(() => save()?.(pastaInput({ title: 'Pozole' }))).toThrow('No');
  store.delListener(failing);
  save()?.(pastaInput({ title: 'Pozole rojo' }));
  const added = Object.entries(store.getTable('recipes')).filter(([rowId]) => rowId !== id);
  expect(added).toMatchObject([[expect.any(String), { title: 'Pozole rojo' }]]);
  const lines = Object.values(store.getTable('recipeIngredients'));
  expect(lines.filter(({ recipeId }) => recipeId !== id)).toHaveLength(2);
});

describe('«Eliminadas recientemente»', () => {
  const strings = es.deletedRecipes;
  const RESULT = { isView: true };
  let other: string;

  beforeEach(async () => {
    other = addRecipe(store, pastaInput({ title: 'Flan' }), deps);
    moveToRecentlyDeleted(store, id, () => 2);
    moveToRecentlyDeleted(store, other, () => 1);
    await open(Deleted);
  });
  const rowOf = (recipeId: string) =>
    mockScreen.rows.findLast(({ recipe }) => recipe.id === recipeId);

  it('leaves the focus to the button after cancelling, also with an earlier result', async () => {
    await press(rowOf(other)?.onRecover);
    expect(mockScreen.texts).toContain(strings.recovered('«Flan»'));
    expect(mockFocusOn).toHaveBeenCalledWith(RESULT);

    await press(rowOf(id)?.onDeleteForGood);
    expect(mockScreen.texts).not.toContain(strings.recovered('«Flan»'));
    await press(mockScreen.dialog?.onCancel);
    await press(mockScreen.dialog?.onClosed);
    expect(mockFocusOn).not.toHaveBeenCalledWith(RESULT);
    expect(isRecentlyDeleted(store, id)).toBe(true);
  });

  it('moves the focus to the result, whenever the dialog says that it closed', async () => {
    await press(rowOf(id)?.onDeleteForGood);
    await press(() => {
      mockScreen.dialog?.onConfirm();
      mockScreen.dialog?.onClosed?.(); // Android: at once, before there is a result.
      expect(mockFocusOn).not.toHaveBeenCalledWith(RESULT);
    });
    expect(mockScreen.texts).toContain(strings.deleted('«Mole»'));
    expect(mockFocusOn).toHaveBeenCalledWith(RESULT);
    await press(mockScreen.dialog?.onClosed); // The others: once it has faded out.
    expect(mockFocusOn).toHaveBeenCalledWith(RESULT);
  });

  it('says so if it was recovered meanwhile, or could not be deleted', async () => {
    await press(rowOf(id)?.onDeleteForGood);
    await press(() => void recoverRecipe(store, id));
    await press(mockScreen.dialog?.onConfirm);
    expect(mockScreen.texts).toContain(strings.notDeleted('«Mole»'));

    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockNow.merge.mockRejectedValue(new Error('No'));
    await press(rowOf(other)?.onDeleteForGood);
    await press(mockScreen.dialog?.onConfirm);
    expect(mockScreen.texts).toContain(strings.deleteFailed('«Flan»'));
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

it('keeps one whose 30 days are over in the list, the last one, and it can be recovered', async () => {
  const newer = addRecipe(store, pastaInput({ title: 'Flan' }), deps);
  const deletedAt = Date.now() - 45 * 24 * 60 * 60_000;
  moveToRecentlyDeleted(store, id, () => deletedAt);
  moveToRecentlyDeleted(store, newer);
  await open(Deleted);
  expect(mockScreen.rows.map(({ recipe }) => recipe.id)).toEqual([newer, id]);
  const texts = mockScreen.rows.map(({ recipe, today }) =>
    es.deletedRecipes.daysLeft(daysLeft(recipe.deletedAt, today.getTime()) ?? -1),
  );
  expect(texts).toEqual(['Quedan 30 días', expect.stringMatching(/^Ya pasaron los 30 días/)]);
  await press(mockScreen.rows.at(-1)?.onRecover);
  expect(isRecentlyDeleted(store, id)).toBe(false);
});
