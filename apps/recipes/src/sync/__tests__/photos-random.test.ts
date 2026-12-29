import { backupOf, openBackup } from '@/lib/backup/__tests__/backup-helpers';
import { applyRestore } from '@/lib/backup/apply-restore';
import { photoIdOf } from '@/lib/photo-files';
import { orphansIn, pastaInput, randomFrom } from '@/store/__tests__/helpers';
import { type AppStore, createAppStore } from '@/store/create-store';
import { checkDeletions, deleteMarkedRecipes } from '@/store/deletion-rule';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { allCells, applyStamped } from '@/store/mergeable-stamps';
import { moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import {
  photosToSend,
  photoSent,
  photoToShow,
  recoverPhoto,
  removePhotos,
  replacedPhotos,
} from '@/store/recipe-photos';
import { isPhotoIn } from '@/store/photo-places';
import { addRecipe, type Deps, updateRecipe } from '@/store/recipes';

import { createFakeApp, createFakeRoom, type FakeApp, SPACE } from './fake-room';

/**
 * A household with photos in the cloud, over the app's own connection: three devices, one more
 * with an app that knows nothing of these photos, and then a new space (decisions 0032 and 0034).
 * What S8.4 and S8.5 will do with the network is done here at once.
 */

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/lib/uuid', () => ({ newId: () => 'unused' }));

const MINUTE = 60_000;
let apps: FakeApp[] = [];
/** Jest doesn't stop a test that took too long: it would go on, with real timers, and never end. */
let isOver = false;

async function pass(ms: number) {
  if (isOver) throw new Error('The test is over');
  await jest.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  isOver = false;
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
});
afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  apps = [];
  await pass(MINUTE);
  isOver = true;
  jest.useRealTimers();
});

/** `createFakeApp` of an app from before the photos: nothing of theirs syncs, nor is deleted. */
function loadOldApp(): typeof createFakeApp {
  let old: typeof createFakeApp | undefined;
  jest.isolateModules(() => {
    jest.doMock('@/store/synced-data', () => {
      const actual = jest.requireActual('@/store/synced-data');
      return {
        ...actual,
        tableSyncs: (id: string) => id !== 'recipePhotos' && actual.tableSyncs(id),
        cellSyncs: (id: string, cell: string) =>
          id !== 'recipePhotos' && actual.cellSyncs(id, cell),
      };
    });
    jest.doMock('@/store/deletion-rule', () => {
      const actual = jest.requireActual('@/store/deletion-rule');
      const known = ({ recipePhotos: _photos, ...changes }: Record<string, unknown>) => changes;
      return {
        ...actual,
        checkDeletions(...args: unknown[]) {
          const check = actual.checkDeletions(...args);
          return { ...check, changes: known(check.changes) };
        },
      };
    });
    old = jest.requireActual<typeof import('./fake-room')>('./fake-room').createFakeApp;
  });
  jest.dontMock('@/store/synced-data');
  jest.dontMock('@/store/deletion-rule');
  if (old === undefined) throw new Error('Not loaded');
  return old;
}
const createOldApp = loadOldApp();

/** The id of the photo that a device shows for each recipe. */
const shownOn = (store: AppStore, spaceId: string) =>
  Object.fromEntries(
    store
      .getRowIds('recipes')
      .sort()
      .map((id) => {
        const shown = photoToShow(store, id, spaceId);
        return [id, shown?.kind === 'local' ? photoIdOf(shown.photoUri) : shown?.photoId];
      }),
  );

/** The rows of a space's photos. A device also keeps those of the space before, for itself. */
const rowsOf = (store: AppStore, spaceId: string) =>
  Object.fromEntries(
    Object.entries(store.getTable('recipePhotos')).filter(([id]) => isPhotoIn(store, id, spaceId)),
  );

/** Whether this device knows of a photo, deleted or not. */
const knows = (store: AppStore, photoId: string) =>
  allCells(store, { recipePhotos: { [photoId]: true } }).recipePhotos?.[photoId] !== undefined;

const TOTAL = {
  ...{ sent: 0, picked: 0, removed: 0, recovered: 0, deleted: 0, broughtBack: 0, restored: 0 },
  ...{ byOld: 0, conflicts: 0, adopted: 0 },
};

async function live(seed: number, isOnlyPicks: boolean) {
  const random = randomFrom(seed);
  let last = 0;
  const deps: Deps = { newId: () => `id-${++last}`, now: Date.now };
  const newPhoto = () =>
    `photo:${String(seed).padStart(8, '0')}-0000-4000-8000-${String(++last).padStart(12, '0')}`;
  const pick = <Item>(items: readonly [Item, ...Item[]]): Item =>
    items[random(items.length)] ?? items[0];
  let spaceId = SPACE;
  /** All that the cloud of the space got, with its recipe, and when it was picked. */
  const cloud = new Map<string, Readonly<{ recipeId: string; order: number }>>();
  const picks = new Map<string, number>();
  const pickPhoto = () => {
    const uri = newPhoto();
    picks.set(photoIdOf(uri) ?? '', picks.size);
    return uri;
  };

  const start = createAppStore();
  for (let count = 0; count < 4; count++) {
    const photoUri = random(2) === 0 ? pickPhoto() : '';
    addRecipe(start, pastaInput({ title: `R${count}`, photoUri }), deps);
    await pass(10);
  }
  const backup = await openBackup(await backupOf(start, async () => new Uint8Array([1])));

  async function restore(store: AppStore) {
    await applyRestore({
      store,
      backup,
      restorePhoto: async () => pickPhoto(),
      removePhoto: () => undefined,
      storage: {
        merge: createDeletionKeeper(store).merge,
        save: async () => true,
        whenSaved: (action) => action(),
      },
    });
    TOTAL.restored++;
  }

  function send(store: AppStore) {
    for (const photo of photosToSend(store, spaceId, Date.now())) {
      cloud.set(photo.photoId, {
        recipeId: photo.recipeId,
        order: picks.get(photo.photoId) ?? -1,
      });
      photoSent(store, photo, spaceId, Date.now());
      TOTAL.sent++;
    }
  }

  /** What S8.4 will do once a photo is downloaded. */
  function download(store: AppStore) {
    for (const id of store.getRowIds('recipes')) {
      const shown = photoToShow(store, id, spaceId);
      const uri = store.getCell('recipes', id, 'photoUri') ?? '';
      const isWaiting = photosToSend(store, spaceId, Date.now()).some(
        ({ recipeId }) => recipeId === id,
      );
      if (shown?.kind === 'remote' && !isWaiting && uri !== `photo:${shown.photoId}`) {
        store.setCell('recipes', id, 'photoUri', `photo:${shown.photoId}`);
        TOTAL.adopted++;
      }
    }
  }

  const edit = (store: AppStore, id: string, photoUri: string) =>
    updateRecipe(store, id, pastaInput({ title: `E${last++}`, photoUri }), deps);

  async function act(store: AppStore) {
    const [first, ...others] = store.getRowIds('recipes').sort();
    const id = first === undefined ? undefined : pick([first, ...others]);
    const photoUri = (id !== undefined && store.getCell('recipes', id, 'photoUri')) || '';
    const what = random(isOnlyPicks ? 60 : 100);
    if (id === undefined || what < 4) {
      addRecipe(store, pastaInput({ title: `N${last}`, photoUri: pickPhoto() }), deps);
    } else if (what < 28) {
      edit(store, id, pickPhoto());
      TOTAL.picked++;
    } else if (what < 45) {
      send(store);
    } else if (what < 52) {
      download(store);
    } else if (what < 60) {
      edit(store, id, photoUri);
    } else if (what < 67) {
      edit(store, id, '');
      removePhotos(store, id, Date.now());
      TOTAL.removed++;
    } else if (what < 81) {
      const [one, ...more] = replacedPhotos(store, spaceId);
      if (one && recoverPhoto(store, pick([one, ...more]).id, spaceId, Date.now()))
        TOTAL.recovered++;
    } else if (what < 87) {
      moveToRecentlyDeleted(store, id);
    } else if (what < 92) {
      if (recoverRecipe(store, id)) TOTAL.broughtBack++;
    } else if (what < 96) {
      moveToRecentlyDeleted(store, id);
      await pass(10);
      applyStamped(store, deleteMarkedRecipes(store, [id]));
      TOTAL.deleted++;
    } else {
      await restore(store);
    }
    await pass(500 + random(1_500));
  }

  /** What someone does with an app that knows nothing of these photos. */
  async function actOnOld({ store }: FakeApp) {
    expect(store.getRowIds('recipePhotos')).toEqual([]);
    const [first, ...others] = store.getRowIds('recipes').sort();
    if (first === undefined) return;
    const id = pick([first, ...others]);
    if (isOnlyPicks || random(3) > 0) {
      edit(store, id, 'photo:only-here');
    } else {
      moveToRecentlyDeleted(store, id);
      await pass(10);
      applyStamped(store, deleteMarkedRecipes(store, [id]));
      TOTAL.byOld++;
    }
    await pass(500);
  }

  const connect = (
    room: ReturnType<typeof createFakeRoom>,
    from?: AppStore,
    spaceCreatedAt?: number,
    create = createFakeApp,
  ) => {
    const content = from?.getMergeableContent();
    const app = create(room, {
      joined: false,
      spaceId,
      ...(spaceCreatedAt !== undefined && { spaceCreatedAt }),
      fill: (store) => void (content && store.setMergeableContent(content)),
    });
    apps.push(app);
    return app;
  };

  /** All go online, upload what they have and rest. Then all of them must agree. */
  async function finish(
    room: ReturnType<typeof createFakeRoom>,
    members: readonly FakeApp[],
    old: FakeApp,
  ) {
    for (let round = 0; round < 3; round++) {
      for (const member of [...members, old]) member.reopen();
      await pass(2 * MINUTE);
      members.forEach(({ store }) => send(store));
      await pass(MINUTE);
      if (round === 1) members.forEach(({ store }) => download(store));
    }
    const [{ store: one }] = members as readonly [FakeApp, ...FakeApp[]];
    const shown = shownOn(one, spaceId);
    for (const { store, connection } of [...members, old]) {
      expect(connection.getState()).toMatchObject({ status: 'synced', isWorking: false });
      expect(orphansIn(store)).toEqual([]);
      expect(store.getRowIds('recipes').sort()).toEqual(one.getRowIds('recipes').sort());
    }
    for (const { store } of members) {
      expect(shownOn(store, spaceId)).toEqual(shown);
      expect(rowsOf(store, spaceId)).toEqual(rowsOf(one, spaceId));
      expect(checkDeletions(store).changes).toEqual({});
    }
    const rows = Object.values(rowsOf(one, spaceId));
    const current = rows.filter(({ replacedAt }) => replacedAt === null);
    expect(new Set(current.map(({ recipeId }) => recipeId)).size).toBe(current.length);
    TOTAL.conflicts += rows.length - current.length;

    // Nobody was told of a photo that isn't there, not even that it was deleted.
    const told = Object.keys(room.store.getMergeableContent()[0][0].recipePhotos?.[0] ?? {});
    expect(told.filter((id) => !cloud.has(id))).toEqual([]);
    for (const [photoId, { recipeId }] of cloud) {
      // It has its row, unless the recipe is really gone. Then somebody still has its id.
      expect([photoId, members.some(({ store }) => knows(store, photoId))]).toEqual([
        photoId,
        true,
      ]);
      if (one.hasRow('recipes', recipeId)) {
        expect(one.hasRow('recipePhotos', photoId)).toBe(true);
      }
    }
    if (isOnlyPicks) {
      const latest = new Map<string, readonly [id: string, order: number]>();
      for (const [photoId, { recipeId, order }] of cloud) {
        if (order > (latest.get(recipeId)?.[1] ?? -1)) latest.set(recipeId, [photoId, order]);
      }
      expect(shown).toMatchObject(
        Object.fromEntries([...latest].map(([recipeId, [photoId]]) => [recipeId, photoId])),
      );
    }
  }

  const room = createFakeRoom();
  const first = connect(room, start);
  await pass(MINUTE);
  const members = [first, connect(room), connect(room)] as const;
  const old = connect(room, undefined, undefined, createOldApp);
  await pass(MINUTE);
  for (let phase = 0; phase < 3; phase++) {
    const away = pick(members);
    away.connection.stop();
    for (let step = 0; step < 9; step++) {
      await (random(9) === 0 ? actOnOld(old) : act(pick(members).store));
    }
    away.reopen();
    await pass(MINUTE);
  }
  await finish(room, members, old);

  // All leave for a new space, which doesn't get what was deleted before.
  apps.forEach(({ connection }) => connection.stop());
  for (let step = 0; step < 5; step++) await act(pick(members).store);
  await pass(60 * MINUTE);
  const newRoom = createFakeRoom();
  spaceId = 'space-2';
  cloud.clear();
  const created = Date.now();
  const moved: FakeApp[] = [];
  for (const { store } of members) {
    moved.push(connect(newRoom, store, created));
    await pass(MINUTE);
    await act(pick([...moved] as [FakeApp, ...FakeApp[]]).store);
  }
  const movedOld = connect(newRoom, old.store, created, createOldApp);
  await finish(newRoom, moved, movedOld);
  const newest = connect(newRoom, undefined, created);
  await pass(MINUTE);
  const [{ store }] = moved as [FakeApp, ...FakeApp[]];
  expect(shownOn(newest.store, spaceId)).toEqual(shownOn(store, spaceId));
  expect(newest.store.getTable('recipePhotos')).toEqual(rowsOf(store, spaceId));
}

it('shows the same photo on all, and no uploaded one is without its row', async () => {
  for (let seed = 1; seed <= 16; seed++) {
    await live(seed, false);
  }
  // It did try all of that.
  expect(Object.entries(TOTAL).filter(([, count]) => count < 3)).toEqual([]);
}, 120_000);

it('shows the one picked last, if nobody takes away nor recovers any', async () => {
  for (let seed = 101; seed <= 108; seed++) {
    await live(seed, true);
  }
}, 120_000);
