import { randomUUID } from 'crypto';

import { type AppStore, createAppStore } from '@/store/create-store';
import { placePhoto } from '@/store/photo-places';
import { deleteReplacedPhotos, recoverPhoto, removePhotos } from '@/store/recipe-photos';
import { mergeChanges } from '@/store/mergeable-content';
import { addRecipe, deleteRecipe } from '@/store/recipes';
import { moveToRecentlyDeleted } from '@/store/recently-deleted';
import { pastaInput } from '@/store/__tests__/helpers';

import { photoIdOf } from '../../photo-files';
import type { PhotoAnswer, PhotoFile, UploadAnswer } from '../client';
import { createCloudPhotos, type DevicePhotos, LATE_MS } from '../cloud-photos';
import type { UploadTarget } from '../uploads';

const SPACE = 'space-1';
const BYTES = new Uint8Array([1]);
const NOW = Date.UTC(2027, 0, 1, 12);
const deps = { newId: () => randomUUID(), now: () => Date.now() };
const uriOf = (photoId: string) => `photo:${photoId}.jpg`;
const nameOf = ({ photoId, size }: PhotoFile) => `${photoId} ${size}`;

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask'] }));
afterEach(() => jest.useRealTimers());
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** A device whose files are in memory, connected to its space. */
function setup({ store = createAppStore() }: Readonly<{ store?: AppStore }> = {}) {
  const files = new Set<string>();
  const asked: string[] = [];
  const state = {
    answer: async (_file: PhotoFile): Promise<PhotoAnswer> => ({ bytes: BYTES }),
    lists: 0,
  };
  const device: DevicePhotos = {
    uriOf,
    async list() {
      state.lists++;
      return [...files].map((name): PhotoFile => {
        const [photoId = '', size] = name.split(' ');
        return { photoId, size: size === 'full' ? 'full' : 'thumbnail' };
      });
    },
    isKept: async (file) => files.has(nameOf(file)),
    keep: async (file) => void files.add(nameOf(file)),
    read: async (file) => (files.has(nameOf(file)) ? BYTES : undefined),
    remove(photoId) {
      files.delete(nameOf({ photoId, size: 'full' }));
      files.delete(nameOf({ photoId, size: 'thumbnail' }));
    },
    inTurn: (_file, _signal, action) => action(),
  };
  const photos = createCloudPhotos({ store, whenSaved: (action) => action(), device });
  photos.start();
  let leave = photos.enter(SPACE);
  const source = {
    ask(file: PhotoFile) {
      asked.push(nameOf(file));
      return state.answer(file);
    },
    serverNow: () => Date.now(),
  };
  const keepBoth = (photoId: string) => {
    files.add(nameOf({ photoId, size: 'thumbnail' }));
    files.add(nameOf({ photoId, size: 'full' }));
  };
  const own = (id: string) => store.getCell('recipes', id, 'photoUri') ?? '';
  return {
    ...{ store, files, asked, state, device, photos, keepBoth, own },
    connect: () => photos.connect(source),
    leave: () => leave(),
    enter: (space?: string) => void (leave = photos.enter(space)),
    shown: (id: string) => photos.uriOf(id, own(id)),
    detail: (id: string) => photos.detailOf(id, own(id)),
    add: (photoUri = '') => addRecipe(store, pastaInput({ photoUri }), deps),
    /** Another device picked it, and the row has arrived. */
    arrive(recipeId: string, photoId = randomUUID() as string, pickedAt = Date.now() + 1) {
      store.setRow('recipePhotos', photoId, { recipeId, pickedAt, replacedAt: null });
      placePhoto(store, photoId, SPACE);
      return photoId;
    },
  };
}
const replaced = (store: AppStore, photoId: string) =>
  store.setCell('recipePhotos', photoId, 'replacedAt', Date.now());

it('does nothing at all while no recipe has a photo of the cloud', async () => {
  const { photos, state, asked, connect, add, shown, detail } = setup();
  const ids = ['', 'photo:own.jpg', uriOf(randomUUID()), 'https://x.test/a.jpg'].map(add);
  connect();
  ids.forEach((id) => photos.open(id));
  await pass(60_000);
  expect(state.lists).toBe(0);
  expect(asked).toEqual([]);
  expect(ids.map((id) => [shown(id), detail(id)])).toEqual(
    ['', 'photo:own.jpg', shown(ids[2] ?? ''), 'https://x.test/a.jpg'].map((uri) => [uri, 'full']),
  );
});

it('brings the thumbnails by themselves, and the full photo when its recipe is opened', async () => {
  const { store, photos, asked, connect, add, arrive, shown, detail, own } = setup();
  const [one, two] = [add(), add()];
  const [a, b] = [arrive(one), arrive(two)];
  connect();
  await pass(0);
  expect(asked).toEqual([`${b} thumbnail`, `${a} thumbnail`]);
  expect([shown(one), detail(one), own(one)]).toEqual([uriOf(a), 'thumbnail', '']);
  photos.open(one);
  await pass(0);
  expect(asked.slice(2)).toEqual([`${a} full`]);
  expect([shown(one), detail(one)]).toEqual([uriOf(a), 'full']);
  // It is this device's own now, for a backup and after leaving.
  expect(own(one)).toBe(uriOf(a));
  expect(store.getCell('recipes', one, 'photoPickedAt')).toBe(NOW + 1);
  expect(own(two)).toBe('');
});

it('brings first the one that is open, then the recipes, and last those recently deleted', async () => {
  const { store, photos, asked, state, connect, add, arrive } = setup();
  const ids = Array.from({ length: 6 }, () => add());
  const photoIds = ids.map((id) => arrive(id));
  moveToRecentlyDeleted(store, ids[5] ?? '');
  photos.open(ids[0] ?? '');
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { bytes: BYTES };
  };
  connect();
  await pass(1_000);
  const order = [0, 4, 3].map((index) => `${photoIds[index]} thumbnail`);
  expect(asked.slice(0, 3)).toEqual(order);
  expect(asked.at(-1)).toBe(`${photoIds[5]} thumbnail`);
});

it('keeps showing the photo of before until the later one is here, and keeps its files', async () => {
  const { photos, files, asked, state, connect, add, arrive, shown, detail, keepBoth, store, own } =
    setup();
  const before = randomUUID();
  keepBoth(before);
  const id = add(uriOf(before));
  arrive(id, before, NOW - 1);
  const later = arrive(id);
  replaced(store, before);
  photos.open(id);
  for (const error of ['not_there', 'daily_limit'] as const) {
    state.answer = async () => ({ error });
    connect()();
    await pass(0);
    expect([shown(id), detail(id)]).toEqual([uriOf(before), 'full']);
  }
  state.answer = async () => ({ bytes: BYTES });
  connect();
  await pass(2 * 24 * 60 * 60_000);
  expect([shown(id), own(id)]).toEqual([uriOf(later), uriOf(later)]);
  expect(files).toContain(`${before} full`);
  expect(asked).not.toContain(`${before} full`);
});

it('keeps the file of a photo that is only here once another one takes its place', async () => {
  const { store, files, photos, connect, add, arrive, shown, own, keepBoth } = setup();
  const onlyHere = randomUUID();
  keepBoth(onlyHere);
  const id = add(uriOf(onlyHere));
  const later = arrive(id, undefined, NOW + 60_000);
  photos.open(id);
  connect();
  await pass(0);
  expect([shown(id), own(id)]).toEqual([uriOf(later), uriOf(later)]);
  connect(); // Which removes the files that nobody needs.
  await pass(0);
  expect(files).toContain(`${onlyHere} full`);
  expect(store.getRowIds('photosWaiting')).toEqual([onlyHere]);
});

it('does not download what this device has, and does if the browser cleared it', async () => {
  const { store, asked, connect, add, arrive, shown, keepBoth, files } = setup();
  const [here, gone] = [randomUUID(), randomUUID()];
  keepBoth(here);
  const [one, two] = [add(uriOf(here)), add(uriOf(gone))];
  arrive(one, here, NOW);
  arrive(two, gone, NOW);
  await pass(0);
  expect(shown(two)).toBe(''); // So that the screen draws it when it comes.
  connect();
  await pass(0);
  expect(asked).toEqual([`${gone} thumbnail`]);
  expect(shown(two)).toBe(uriOf(gone));
  // One that the person picks here is on the device before its recipe says so.
  const picked = randomUUID();
  keepBoth(picked);
  store.setCell('recipes', one, 'photoUri', uriOf(picked));
  arrive(one, picked, NOW + 5);
  await pass(0);
  expect(shown(one)).toBe(uriOf(picked));
  expect(asked).toHaveLength(1);
  expect(files.size).toBe(5);
});

it('says of an open recipe whether its photo is coming', async () => {
  const { photos, state, connect, add, arrive, detail, shown } = setup();
  const id = add();
  arrive(id);
  photos.open(id);
  await pass(0);
  expect([shown(id), detail(id)]).toEqual(['', 'later']);
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { error: 'not_there' };
  };
  connect();
  await pass(0);
  expect(detail(id)).toBe('loading');
  await pass(10);
  expect(detail(id)).toBe('later');
});

it('tells who watches, also when a photo starts or fails', async () => {
  const { photos, connect, add, arrive } = setup();
  const watcher = jest.fn();
  const stop = photos.watch(watcher);
  const id = add();
  arrive(id);
  connect();
  await pass(0);
  expect(watcher).toHaveBeenCalled();
  stop();
  watcher.mockClear();
  arrive(id);
  expect(watcher).not.toHaveBeenCalled();
});

it('shows after leaving the space what it had, and downloads nothing more', async () => {
  const { connect, leave, enter, add, arrive, shown, asked, state, files } = setup();
  const [one, two] = [add(), add()];
  const a = arrive(one);
  connect();
  await pass(0);
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { bytes: BYTES };
  };
  arrive(two);
  await pass(1);
  expect(asked).toHaveLength(2);
  leave();
  enter();
  await pass(60 * 60_000);
  expect([shown(one), shown(two)]).toEqual([uriOf(a), '']);
  expect(files.size).toBe(1);
  // In another space nobody has uploaded them.
  enter('another');
  connect();
  await pass(60 * 60_000);
  expect(asked).toHaveLength(2);
  expect(shown(one)).toBe(uriOf(a));
});

it('shows none once someone took it away, and brings nothing', async () => {
  const { store, connect, add, arrive, shown, detail, asked, keepBoth } = setup();
  const photo = randomUUID();
  keepBoth(photo);
  const id = add(uriOf(photo));
  arrive(id, photo, NOW);
  removePhotos(store, id, NOW + 1);
  connect();
  await pass(0);
  expect([shown(id), detail(id), asked]).toEqual(['', 'full', []]);
});

it('ignores an id that is not one, which would go into an address and a file', async () => {
  const { connect, add, arrive, shown, asked } = setup();
  const ids = ['../sync/space', 'a?b', randomUUID().toUpperCase(), ''].map((photoId) => {
    const id = add();
    arrive(id, photoId);
    return id;
  });
  connect();
  await pass(0);
  expect(asked).toEqual([]);
  expect(ids.map(shown)).toEqual(['', '', '', '']);
});

it('deletes the files of a photo only once its row was deleted for good and no recipe has it', async () => {
  const { store, files, connect, add, arrive, keepBoth, own } = setup();
  const [shown, old, ofDeleted, kept, mine] = Array.from({ length: 5 }, () => randomUUID());
  [shown, old, ofDeleted, kept, mine].forEach((photoId) => keepBoth(photoId ?? ''));
  const [one, two, three] = [add(), add(), add(uriOf(kept ?? ''))];
  add(uriOf(mine ?? '')); // It has no row yet.
  arrive(one, old, NOW - 5);
  arrive(one, shown);
  arrive(two, ofDeleted);
  arrive(three, kept);
  replaced(store, old ?? '');
  const has = (photoId = '') => files.has(`${photoId} full`);
  const inForm = randomUUID(); // Picked in a form that isn't saved yet.
  keepBoth(inForm);
  connect()();
  await pass(0);
  expect(files.size).toBe(12); // A replaced one can be recovered.
  await mergeChanges(store, deleteReplacedPhotos(store, [old ?? '']));
  deleteRecipe(store, two);
  store.delRow('recipePhotos', kept ?? '');
  connect();
  await pass(0);
  expect([shown, old, ofDeleted, kept, mine].map(has)).toEqual([true, false, false, true, true]);
  expect(photoIdOf(own(three))).toBe(kept);
  expect(has(inForm)).toBe(true);
});

it('waits if the photos of this device can not be listed, and tries again', async () => {
  const { device, asked, connect, add, arrive, shown } = setup();
  const list = jest.spyOn(device, 'list').mockRejectedValue(new Error('Refused'));
  const id = add(uriOf(randomUUID()));
  arrive(id);
  const disconnect = connect();
  await pass(60_000);
  expect(asked).toEqual([]);
  expect(shown(id)).not.toBe('');
  list.mockRestore();
  disconnect();
  connect();
  await pass(0);
  expect(asked).toHaveLength(1);
});

it('copes with 900 photos, a few minutes at most', async () => {
  const { files, asked, state, connect, add, arrive, store } = setup();
  store.transaction(() => {
    for (let count = 0; count < 900; count++) arrive(add());
  });
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { bytes: BYTES };
  };
  connect();
  await pass(3 * 60_000);
  expect([files.size, asked.length]).toEqual([900, 900]);
});

describe('the full photos that are missing', () => {
  it('are counted, and come all when asked, also those of recently deleted recipes', async () => {
    const { store, photos, files, connect, add, arrive, own } = setup();
    const ids = Array.from({ length: 5 }, () => add());
    const photoIds = ids.map((id) => arrive(id));
    moveToRecentlyDeleted(store, ids[4] ?? '');
    await pass(0);
    expect([photos.countMissing(), photos.missingState()]).toEqual([5, 'stuck']);
    connect();
    await pass(0);
    expect([photos.countMissing(), photos.missingState()]).toEqual([5, 'ready']);
    const stop = photos.bringMissing();
    expect(photos.missingState()).toBe('coming');
    await pass(0);
    expect(photos.countMissing()).toBe(0);
    expect(photoIds.every((photoId) => files.has(`${photoId} full`))).toBe(true);
    // In `photoUri`, so a backup has them, also after leaving.
    expect(ids.map(own)).toEqual(photoIds.map(uriOf));
    stop();
  });

  it('stop coming when the question closes, and say so if they can not come', async () => {
    const { photos, asked, state, connect, add, arrive } = setup();
    for (let count = 0; count < 9; count++) arrive(add());
    connect();
    await pass(0);
    state.answer = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { bytes: BYTES };
    };
    const stop = photos.bringMissing();
    await pass(0);
    stop();
    await pass(60_000);
    expect(asked.filter((name) => name.endsWith('full'))).toHaveLength(3);
    expect(photos.countMissing()).toBe(6);
    state.answer = async () => ({ error: 'daily_limit' });
    photos.bringMissing();
    await pass(0);
    expect(photos.missingState()).toBe('stuck');
  });
});

it('tells once of a change of many recipes', async () => {
  const { store, photos, add, arrive } = setup();
  const ids = Array.from({ length: 50 }, () => add());
  arrive(ids[0] ?? '');
  await pass(0);
  const watcher = jest.fn();
  photos.watch(watcher);
  store.transaction(() => {
    ids.forEach((id) =>
      store.setPartialRow('recipes', id, { photoUri: 'photo:x', photoPickedAt: 5 }),
    );
  });
  expect(watcher).toHaveBeenCalledTimes(1);
});

describe('the photos that a recipe had', () => {
  it('are downloaded only while someone looks at them, and just their thumbnails', async () => {
    const { store, photos, asked, connect, add, arrive } = setup();
    const id = add();
    const [old, now] = [arrive(id, undefined, 1), arrive(id, undefined, 2)];
    replaced(store, old);
    connect();
    photos.open(id);
    await pass(60_000);
    expect(asked).toEqual([`${now} thumbnail`, `${now} full`]);
    expect(photos.replacedOf(id).map((photo) => photo.id)).toEqual([old]);
    expect(photos.replacedOf(id)).toBe(photos.replacedOf(id));
    expect(photos.previewOf(old)).toBe('');
    photos.preview(old);
    expect(photos.isPreviewComing(old)).toBe(true);
    await pass(0);
    expect(asked.slice(2)).toEqual([`${old} thumbnail`]);
    expect(photos.previewOf(old)).toBe(uriOf(old));
  });

  it('do not come once the screen closed, nor from another space', async () => {
    const { store, photos, asked, connect, add, arrive, enter, leave } = setup();
    const id = add();
    const old = arrive(id);
    replaced(store, old);
    photos.preview(old)();
    connect();
    await pass(60_000);
    expect(asked).toEqual([]);
    leave();
    enter('space-2');
    connect();
    photos.preview(old);
    await pass(60_000);
    expect([asked, photos.replacedOf(id)]).toEqual([[], []]);
  });

  it('take the place of the one shown once recovered, which can be recovered in turn', async () => {
    const { store, photos, connect, add, arrive, shown, own } = setup();
    const id = add();
    const [old, now] = [arrive(id, undefined, 1), arrive(id, undefined, 2)];
    replaced(store, old);
    connect();
    photos.open(id);
    photos.preview(old);
    await pass(0);
    expect(own(id)).toBe(uriOf(now));
    expect(recoverPhoto(store, old, SPACE, Date.now())).toBe(true);
    expect(shown(id)).toBe(uriOf(old)); // At once, as its thumbnail is here.
    await pass(0);
    expect(own(id)).toBe(uriOf(old));
    expect(photos.replacedOf(id).map((photo) => photo.id)).toEqual([now]);
    photos.preview(now);
    await pass(0);
    expect(recoverPhoto(store, now, SPACE, Date.now())).toBe(true);
    expect(shown(id)).toBe(uriOf(now));
  });
});

describe('the photos that are only on this device', () => {
  const target = (answer: UploadAnswer): UploadTarget => ({
    spaceId: SPACE,
    send: async () => answer,
    serverNow: () => Date.now(),
    hasRoom: () => true,
  });
  const addOwn = ({ add, keepBoth }: ReturnType<typeof setup>) => {
    const photoId = randomUUID();
    keepBoth(photoId);
    add(uriOf(photoId));
  };

  it('are counted once they take a while, and not for one that is just going up', async () => {
    const all = setup();
    const { photos } = all;
    photos.upload(target('stored'));
    addOwn(all);
    const seen: number[] = [];
    photos.watch(() => void seen.push(photos.photosLeft()));
    await pass(2 * LATE_MS);
    expect([photos.photosLeft(), Math.max(0, ...seen)]).toEqual([0, 0]);
    photos.upload(target('unavailable'));
    [1, 2, 3].forEach(() => addOwn(all));
    await pass(LATE_MS - 1);
    expect(photos.photosLeft()).toBe(0);
    await pass(1);
    expect(photos.photosLeft()).toBe(3);
    photos.upload(target('stored'));
    await pass(10 * 60_000);
    expect(photos.photosLeft()).toBe(0);
  });

  it('are counted at once if they do not fit, and no longer after leaving', async () => {
    const all = setup();
    addOwn(all);
    all.photos.upload(target('full'));
    await pass(0);
    expect([all.photos.isFull(), all.photos.photosLeft()]).toEqual([true, 1]);
    all.leave();
    await pass(2 * LATE_MS);
    expect(all.photos.photosLeft()).toBe(0);
  });

  it('do not count the ones without files, which nothing can send', async () => {
    const all = setup();
    all.add(uriOf(randomUUID()));
    all.photos.upload(target('stored'));
    await pass(2 * LATE_MS);
    expect(all.photos.photosLeft()).toBe(0);
  });
});
