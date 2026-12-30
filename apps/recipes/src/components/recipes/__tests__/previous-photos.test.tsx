import { act, type ComponentProps, type PropsWithChildren } from 'react';

import type * as PhotosScreen from '@/app/recipes/photos/[id]';
import type { PreviousPhotoRow } from '@/components/recipes/previous-photo-row';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { CloudPhotosContext } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { createCloudPhotos } from '@/lib/cloud-photos/cloud-photos';
import { type AppStore, createAppStore } from '@/store/create-store';
import { TinyBaseProvider } from '@/store/hooks';
import { placePhoto } from '@/store/photo-places';
import { photoToShow } from '@/store/recipe-photos';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const SPACE = 'one';
const DAY = 24 * 60 * 60_000;
const mockNow: { store?: AppStore; id: string; status: string } = { id: '', status: 'synced' };
const mockScreen: { rows: ComponentProps<typeof PreviousPhotoRow>[]; texts: unknown[] } = {
  rows: [],
  texts: [],
};
const mockGoBack = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: mockNow.id }) }));
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, ScrollView: mockInside }));
jest.mock('@/components/recipes/previous-photo-row', () => ({
  PreviousPhotoRow(props: ComponentProps<typeof PreviousPhotoRow>) {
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
jest.mock('@/hooks/use-go-back', () => ({ useGoBack: () => mockGoBack }));
jest.mock('@/hooks/use-membership', () => ({
  useMembership: () => ({ status: 'member', id: 'one', access: {} }),
}));
jest.mock('@/hooks/use-today', () => {
  const today = new Date();
  return { useToday: () => today };
});
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/store/store-provider', () => ({ useAppStore: () => mockNow.store }));
jest.mock('@/sync/sync-provider', () => ({
  useSync: () => ({ state: { status: mockNow.status } }),
}));

// Not a normal import, which would run before what the mocks above use.
const { default: Photos } = jest.requireActual<typeof PhotosScreen>('@/app/recipes/photos/[id]');

let root: ReturnType<typeof createTestRoot>;
let store: AppStore;
let id: string;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(mockScreen, { rows: [], texts: [] });
  mockGoBack.mockClear();
  store = createAppStore();
  id = addRecipe(store, pastaInput({ title: 'Mole' }), testDeps());
  Object.assign(mockNow, { store, id, status: 'synced' });
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

/** A photo of the recipe in the space, replaced some days ago, or the one that it has. */
function addPhoto(photoId: string, daysAgo?: number) {
  const replacedAt = daysAgo === undefined ? null : Date.now() - daysAgo * DAY;
  store.setRow('recipePhotos', photoId, { recipeId: id, pickedAt: 1, replacedAt });
  placePhoto(store, photoId, SPACE);
}
async function open() {
  const photos = createCloudPhotos({
    store,
    whenSaved: (action) => action(),
    device: {
      uriOf: (photoId) => `photo:${photoId}`,
      list: async () => [],
      read: async () => undefined,
      isKept: async () => false,
      keep: async () => undefined,
      remove: () => undefined,
      inTurn: (_file, _signal, action) => action(),
    },
  });
  photos.start();
  photos.enter(SPACE);
  await act(async () =>
    root.render(
      <TinyBaseProvider store={store}>
        <CloudPhotosContext value={photos}>
          <Photos />
        </CloudPhotosContext>
      </TinyBaseProvider>,
    ),
  );
}

it('offers those of the last 30 days, recovers one at once and goes back to the recipe', async () => {
  addPhoto('now');
  addPhoto('old', 20);
  addPhoto('newer', 2);
  addPhoto('late', 33); // Still there, but nobody promised it.
  await open();
  expect(mockScreen.rows.map(({ photo }) => photo.id)).toEqual(['newer', 'old']);
  await act(async () => mockScreen.rows.at(-1)?.onRecover?.());
  expect(photoToShow(store, id, SPACE)).toEqual({ kind: 'remote', photoId: 'old' });
  expect(store.getCell('recipePhotos', 'now', 'replacedAt')).toEqual(expect.any(Number));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  // While it goes back, another press would leave the recipe too.
  expect(mockScreen.rows.at(-1)?.onRecover).toBeUndefined();
});

it('says that the recipe is not there if it was deleted meanwhile', async () => {
  addPhoto('old', 20);
  store.setCell('recipes', id, 'deletedAt', Date.now());
  await open();
  expect(mockScreen.rows).toEqual([]);
  expect(mockScreen.texts).toEqual([es.recipeDetail.notFound]);
});

it('says why it can not recover any without a connection', async () => {
  mockNow.status = 'waiting';
  addPhoto('old', 20);
  await open();
  expect(mockScreen.rows.map(({ onRecover }) => onRecover)).toEqual([undefined]);
  expect(mockScreen.texts).toContain(es.previousPhotos.offline);
});
