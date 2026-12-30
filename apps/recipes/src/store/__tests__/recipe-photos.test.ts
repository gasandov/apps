import { openDevice } from '@/lib/backup/__tests__/backup-helpers';

import { msOf, timeOf } from '../change-times';
import { createAppStore } from '../create-store';
import { deleteExpiredPhotos, PHOTO_CLOCK_KEY } from '../delete-expired';
import type { ClockReading } from '../deletion-clock';
import { deleteMarkedRecipes } from '../deletion-rule';
import { createDeletionKeeper } from '../keep-deletions';
import { allCells, applyStamped } from '../mergeable-stamps';
import { exportContent, mergeContent } from '../mergeable-content';
import { moveToRecentlyDeleted } from '../recently-deleted';
import {
  capPickDates,
  deleteReplacedPhotos,
  keepDownloaded,
  photosToRecover,
  photosToSend,
  type PhotoToSend,
  photoSent,
  photoToShow,
  recoverPhoto,
  rememberUnsent,
  removePhotos,
  replacedPhotos,
  settlePhotos,
} from '../recipe-photos';
import { addRecipe, deleteRecipe, type Deps, isPhotoUsed, updateRecipe } from '../recipes';
import { noteArrivedPhotos } from '../photo-places';
import { createFirstRelay, createRelay, type Relay } from '../relay';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { addSampleRecipes } from '../sample-recipes';
import { pastaInput, SAMPLE_IDS } from './helpers';
import {
  deps,
  type Device,
  finishFirstDownload,
  newDevice,
  newServer,
  now,
  reopen,
  resetClock,
  setTime,
  SPACE,
  sync,
  syncAll,
} from './sync-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

const DAY = 24 * 60 * 60_000;
const YEAR = 365 * DAY;
/** The clock of these tests moves a bit with each thing that asks for it. */
const MOMENT = 1_000;

let last = 0;
const newPhoto = () => `00000000-0000-4000-8000-${String(++last).padStart(12, '0')}`;
const idIn = (uri: string) => uri.replace('photo:', '').replace('.jpg', '');

/** The person picks a photo. Returns its id. */
function pick({ store }: Pick<Device, 'store'>, recipeId: string, id = newPhoto()): string {
  updateRecipe(store, recipeId, pastaInput({ photoUri: `photo:${id}` }), deps);
  return id;
}

/** Uploads all that is only here. */
function send({ store }: Pick<Device, 'store'>, serverNow = now()): PhotoToSend[] {
  const photos = photosToSend(store, SPACE, serverNow);
  photos.forEach((photo) => photoSent(store, photo, SPACE, serverNow));
  return photos;
}

/** The id of the photo that a device shows. */
function shownOn({ store }: Pick<Device, 'store'>, recipeId: string): string | undefined {
  const shown = photoToShow(store, recipeId, SPACE, now());
  return shown?.kind === 'local' ? idIn(shown.photoUri) : shown?.photoId;
}

const settleAll = (...devices: Device[]) =>
  devices.forEach(({ store }) => settlePhotos(store, SPACE));

/** Two devices in a space with a recipe without a photo. */
function household() {
  const server = newServer();
  const [one, two] = [newDevice(), newDevice()];
  const recipeId = addRecipe(one.store, pastaInput(), deps);
  const exchange = () => {
    for (let round = 0; round < 3; round++) {
      syncAll(server, one, two);
      settleAll(one, two);
    }
  };
  exchange();
  return { server, one, two, recipeId, exchange };
}

describe('while nobody uploads', () => {
  it('shows each photo as always, and nothing of photos leaves the device', () => {
    const device = newDevice();
    const { store, relay } = device;
    for (const photoUri of ['', 'photo:old', `photo:${newPhoto()}.jpg`, 'https://x.test/a.jpg']) {
      const id = addRecipe(store, pastaInput({ photoUri }), deps);
      expect(photoToShow(store, id, SPACE)).toEqual(
        photoUri === '' ? undefined : { kind: 'local', photoUri },
      );
    }
    const before = store.getMergeableContentHashes();
    settlePhotos(store, SPACE);
    copyToRelay(store, relay);
    expect(store.getMergeableContentHashes()).toEqual(before);
    expect(JSON.stringify(relay.getMergeableContent())).not.toMatch(/photo/i);
  });
});

describe('a photo to upload', () => {
  it('is one that only this device has and not a link, those of deleted recipes the last', () => {
    const { store } = newDevice();
    const id = newPhoto();
    const recipeId = addRecipe(store, pastaInput({ photoUri: `photo:${id}.jpg` }), deps);
    const pickedAt = now() - 1;
    addRecipe(store, pastaInput({ photoUri: 'https://x.test/a.jpg' }), deps);
    const deleted = addRecipe(store, pastaInput({ photoUri: `photo:${newPhoto()}` }), deps);
    moveToRecentlyDeleted(store, deleted, now);
    const [photo, ...others] = photosToSend(store, SPACE, now());
    expect(others.map((other) => other.recipeId)).toEqual([deleted]);
    expect(photo).toMatchObject({ photoId: id, recipeId, photoUri: `photo:${id}.jpg` });
    expect(Math.abs((photo?.pickedAt ?? 0) - pickedAt)).toBeLessThan(MOMENT);
    send({ store });
    expect(photosToSend(store, SPACE, now())).toEqual([]);
    expect(photoToShow(store, recipeId, SPACE)).toEqual({
      kind: 'local',
      photoUri: `photo:${id}.jpg`,
    });
  });

  it('keeps the date of its pick after other edits', () => {
    const { store } = newDevice();
    const photoUri = `photo:${newPhoto()}`;
    const id = addRecipe(store, pastaInput({ photoUri }), deps);
    const [before] = photosToSend(store, SPACE, now());
    updateRecipe(store, id, pastaInput({ title: 'Otro', photoUri }), deps);
    expect(photosToSend(store, SPACE, now())).toEqual([before]);
  });

  it('can be told of twice, also once it was deleted', () => {
    const { one, recipeId } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, SPACE, now());
    if (photo === undefined) throw new Error('No photo');
    photoSent(one.store, photo, SPACE, now());
    const before = one.store.getMergeableContentHashes();
    photoSent(one.store, photo, SPACE, now());
    expect(one.store.getMergeableContentHashes()).toEqual(before);
    one.store.delRow('recipePhotos', photo.photoId);
    photoSent(one.store, photo, SPACE, now());
    expect(one.store.getRowIds('recipePhotos')).toEqual([]);
  });

  it('can be recovered if the person took it away while it was going up', () => {
    const { one, two, recipeId, exchange } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, SPACE, now());
    if (photo === undefined) throw new Error('No photo');
    updateRecipe(one.store, recipeId, pastaInput(), deps);
    photoSent(one.store, photo, SPACE, now());
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([undefined, undefined]);
    expect(replacedPhotos(two.store, SPACE).map(({ id }) => id)).toEqual([photo.photoId]);
  });

  it('goes away with a recipe that was deleted while it was going up, and leaves its id', () => {
    const { one, two, server, recipeId, exchange } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, SPACE, now());
    if (photo === undefined) throw new Error('No photo');
    deleteRecipe(two.store, recipeId);
    exchange();
    photoSent(one.store, photo, SPACE, now());
    exchange();
    expect(one.store.getRowIds('recipePhotos')).toEqual([]);
    const row = { recipePhotos: { [photo.photoId]: true } };
    expect(allCells(server, row).recipePhotos?.[photo.photoId]?.recipeId?.[0]).toBeUndefined();
    expect(allCells(server, row).recipePhotos).toHaveProperty([photo.photoId]);
  });
});

describe('two photos for a recipe', () => {
  it('shows the one picked last, whichever goes up first, and keeps the other', () => {
    for (const isFirstSentFirst of [true, false]) {
      const { one, two, recipeId, exchange } = household();
      const first = pick(one, recipeId);
      const second = pick(two, recipeId);
      const [early, late] = isFirstSentFirst ? [one, two] : [two, one];
      send(early);
      exchange();
      // The other one still has only its own copy, and doesn't lose it.
      expect(shownOn(one, recipeId)).toBe(isFirstSentFirst ? first : second);
      expect(shownOn(two, recipeId)).toBe(second);
      expect(photosToSend(late.store, SPACE, now())).toHaveLength(1);
      send(late);
      exchange();
      for (const device of [one, two]) {
        expect(shownOn(device, recipeId)).toBe(second);
        expect(replacedPhotos(device.store, SPACE).map(({ id }) => id)).toEqual([first]);
      }
    }
  });

  it('dates the one replaced when the other one came, the same on every device', () => {
    const { one, two, recipeId, exchange } = household();
    pick(one, recipeId);
    pick(two, recipeId);
    send(one);
    const uploadedAt = now();
    send(two);
    exchange();
    const [here] = replacedPhotos(one.store, SPACE);
    expect(replacedPhotos(two.store, SPACE)).toEqual([here]);
    expect(Math.abs((here?.replacedAt ?? 0) - uploadedAt)).toBeLessThan(MOMENT);
  });

  it('brings one back, and that is the one shown on both', () => {
    const { one, two, recipeId, exchange } = household();
    const first = pick(one, recipeId);
    send(one);
    const second = pick(one, recipeId);
    send(one);
    exchange();
    expect(recoverPhoto(two.store, second, SPACE, now())).toBe(false); // It wasn't replaced.
    expect(recoverPhoto(two.store, first, SPACE, now())).toBe(true);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([first, first]);
    expect(replacedPhotos(one.store, SPACE).map(({ id }) => id)).toEqual([second]);
    // The next one picked wins over it.
    const third = pick(one, recipeId);
    send(one);
    exchange();
    expect(shownOn(two, recipeId)).toBe(third);
  });

  it('keeps a recovery made before another device found out that there were two', () => {
    const { server, one, two, recipeId } = household();
    const three = newDevice();
    const old = pick(one, recipeId);
    send(one);
    sync(server, one, two, three);
    const later = pick(two, recipeId);
    send(two);
    sync(server, two);
    sync(server, one);
    settlePhotos(one.store, SPACE); // This one says that the old one was replaced…
    expect(recoverPhoto(one.store, old, SPACE, now())).toBe(true); // …and brings it back.
    sync(server, three); // It sees both as current, later.
    settlePhotos(three.store, SPACE);
    expect(shownOn(three, recipeId)).toBe(later);
    for (let round = 0; round < 3; round++) {
      sync(server, one, two, three);
      settleAll(one, two, three);
    }
    expect([one, two, three].map((device) => shownOn(device, recipeId))).toEqual([old, old, old]);
  });
});

describe('a photo taken away', () => {
  it('goes from every device, and can be recovered', () => {
    const { one, two, recipeId, exchange } = household();
    const id = pick(one, recipeId);
    send(one);
    exchange();
    updateRecipe(two.store, recipeId, pastaInput(), deps);
    removePhotos(two.store, recipeId, now());
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([undefined, undefined]);
    recoverPhoto(one.store, id, SPACE, now());
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([id, id]);
  });

  it('gives way to one that another device still had to upload', () => {
    const { one, two, recipeId, exchange } = household();
    pick(one, recipeId);
    send(one);
    exchange();
    const waiting = pick(two, recipeId);
    removePhotos(one.store, recipeId, now());
    send(two);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([waiting, waiting]);
  });
});

describe('a clock that is wrong by a year', () => {
  /** A device whose clock was wrong when it picked a photo, and was corrected before it went up. */
  async function withWrongPick(error: number, before?: (device: Device) => void) {
    const { server, one, two, recipeId, exchange } = household();
    const clock = { error: 0 };
    const wrong: Device = {
      store: createAppStore(undefined, () => now() + clock.error),
      relay: createRelay(undefined, SPACE),
    };
    sync(server, wrong);
    before?.(wrong);
    clock.error = error;
    const id = newPhoto();
    const photoUri = `photo:${id}`;
    updateRecipe(wrong.store, recipeId, pastaInput({ photoUri }), {
      ...deps,
      now: () => now() + clock.error,
    });
    clock.error = 0;
    await reopen(wrong); // Until then, all that it does has a time from the future.
    return {
      ...{ one, two, recipeId, id, wrong },
      exchange() {
        exchange();
        syncAll(server, wrong);
        settleAll(wrong);
        exchange();
      },
    };
  }

  it('ahead: counts as picked when it goes up, and does not win over later ones', async () => {
    const { one, recipeId, id, wrong, exchange } = await withWrongPick(YEAR);
    const serverNow = now();
    expect(send(wrong, serverNow)).toMatchObject([{ photoId: id, pickedAt: serverNow }]);
    exchange();
    expect(shownOn(one, recipeId)).toBe(id);
    const later = pick(one, recipeId);
    send(one);
    exchange();
    expect([shownOn(one, recipeId), shownOn(wrong, recipeId)]).toEqual([later, later]);
    // On the same device too, although its last pick has a time from the future.
    const last = pick(wrong, recipeId);
    send(wrong);
    exchange();
    expect(shownOn(one, recipeId)).toBe(last);
  });

  it('behind: wins over the photos that were here, as the person saw them', async () => {
    const { one, recipeId, id, wrong, exchange } = await withWrongPick(-YEAR, (device) => {
      const [recipe = ''] = device.store.getRowIds('recipes');
      pick(device, recipe);
      send(device);
    });
    send(wrong);
    exchange();
    expect(shownOn(one, recipeId)).toBe(id);
  });

  it('behind, and never synced: loses to the others, but can be recovered as any other', () => {
    const { one, recipeId, exchange, two } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, SPACE, now());
    const seen = pick(two, recipeId);
    send(two);
    if (photo === undefined) throw new Error('No photo');
    const uploadedAt = now();
    photoSent(one.store, { ...photo, pickedAt: uploadedAt - YEAR }, SPACE, uploadedAt);
    exchange();
    expect(shownOn(one, recipeId)).toBe(seen);
    const [replaced] = replacedPhotos(two.store, SPACE);
    expect(replaced?.id).toBe(photo.photoId);
    // Its days are from now and not from a year ago.
    expect((replaced?.replacedAt ?? 0) - uploadedAt).toBeGreaterThan(-MOMENT);
  });

  it('cannot make a date from the future win for ever, wherever it came from', () => {
    const { one, two, recipeId, exchange } = household();
    const id = pick(one, recipeId);
    photoSent(one.store, { photoId: id, recipeId, pickedAt: now() + YEAR }, SPACE, now());
    exchange();
    expect(shownOn(two, recipeId)).toBe(id);
    const later = pick(two, recipeId);
    send(two);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([later, later]);
    recoverPhoto(one.store, id, SPACE, now());
    exchange();
    expect(shownOn(two, recipeId)).toBe(id);
  });
});

describe('a deleted recipe', () => {
  it('takes its photos with it, also from a device with an older app, and leaves their ids', () => {
    const { server, one, two, recipeId, exchange } = household();
    const ids = [pick(one, recipeId)];
    send(one);
    ids.push(pick(one, recipeId));
    send(one);
    exchange();
    // An older app only deletes what it knows.
    moveToRecentlyDeleted(two.store, recipeId, now);
    const { recipePhotos, ...known } = deleteMarkedRecipes(two.store, [recipeId]);
    expect(Object.keys(recipePhotos ?? {}).sort()).toEqual([...ids].sort());
    const relay = createRelay();
    relay.merge(server);
    applyStamped(relay, known);
    relay.merge(server);
    exchange();
    expect(one.store.getRowIds('recipePhotos')).toEqual([]);
    const rows = Object.fromEntries(ids.map((id) => [id, true]));
    const left = allCells(server, { recipePhotos: rows }).recipePhotos ?? {};
    expect(Object.keys(left).sort()).toEqual([...ids].sort());
    const stamps = Object.values(left).flatMap((cells) => Object.values(cells ?? {}));
    expect(stamps.filter((stamp) => stamp?.[0] !== undefined)).toEqual([]);
  });

  it('comes back with its photo if it is a sample that the others still have', async () => {
    const server = newServer();
    const one = newDevice();
    const [sample] = SAMPLE_IDS;
    addSampleRecipes(one.store);
    const id = pick(one, sample);
    send(one);
    sync(server, one);
    const two = newDevice();
    addSampleRecipes(two.store);
    deleteRecipe(two.store, sample);
    two.relay = createFirstRelay(undefined, SPACE);
    two.relay.merge(server);
    copyFromRelay(two.relay, two.store);
    expect(
      await finishFirstDownload(two.store, two.relay, server.getMergeableContentHashes()),
    ).toBe(true);
    sync(server, two, one);
    expect([shownOn(one, sample), shownOn(two, sample)]).toEqual([id, id]);
  });
});

describe('a replaced photo', () => {
  async function setUp() {
    const device = await openDevice();
    const { store, storage } = device;
    const recipeId = addRecipe(store, pastaInput({ photoUri: `photo:${newPhoto()}` }), deps);
    const [old] = send(device);
    const shown = pick(device, recipeId);
    const start = now();
    send(device);
    const texts = new Map<string, string>();
    const memory = {
      getItem: (key: string) => texts.get(key) ?? null,
      setItem: (key: string, text: string) => void texts.set(key, text),
    };
    const look = (day: number, from: Partial<ClockReading> = { space: SPACE }) => {
      const reading = { now: start + day * DAY, ...from };
      return deleteExpiredPhotos({ store, storage, memory, readClock: () => reading });
    };
    return { ...device, recipeId, old: old?.photoId ?? '', shown, look, texts };
  }

  it('is deleted after 37 days, and only it', async () => {
    const { store, look, old, shown } = await setUp();
    expect(await look(0)).toEqual([]);
    expect(await look(30.1)).toEqual([]);
    expect(await look(36.9)).toEqual([]);
    expect(await look(37.1)).toEqual([old]);
    expect(store.getRowIds('recipePhotos')).toEqual([shown]);
  });

  it('stays 37 days counted here too, whatever its date says', async () => {
    const { store, look, old } = await setUp();
    store.setCell('recipePhotos', old, 'replacedAt', now() - YEAR);
    expect(await look(0)).toEqual([]);
    expect(await look(36)).toEqual([]);
    store.setCell('recipePhotos', old, 'replacedAt', now() + YEAR);
    expect(await look(37.1)).toEqual([]); // Another date starts again.
    expect(await look(75)).toEqual([old]);
  });

  it('is offered for 30 days, although it is there for longer', async () => {
    const { store, old } = await setUp();
    const [{ replacedAt } = { replacedAt: 0 }] = replacedPhotos(store, SPACE);
    const offered = (day: number) =>
      photosToRecover(replacedPhotos(store, SPACE), replacedAt + day * DAY).map(({ id }) => id);
    expect([offered(0), offered(29.9), offered(30.1)]).toEqual([[old], [old], []]);
    expect(recoverPhoto(store, old, SPACE, now())).toBe(true);
  });

  describe('that one device recovers while another looks for those to delete', () => {
    const clocks = new Map<Device, Map<string, string>>();
    beforeEach(() => clocks.clear());

    /** What S8.5 does each time that the device is up to date. */
    function expire(device: Device) {
      const { store } = device;
      const texts = clocks.get(device) ?? new Map<string, string>();
      clocks.set(device, texts);
      const storage = { merge: createDeletionKeeper(store).merge, save: async () => true };
      const memory = {
        getItem: (key: string) => texts.get(key) ?? null,
        setItem: (key: string, text: string) => void texts.set(key, text),
      };
      return deleteExpiredPhotos({
        store,
        storage,
        memory,
        readClock: () => ({ now: now(), space: SPACE }),
      });
    }

    /** X was replaced by Y. On that day, `one` looks for it and `two` recovers it, before they sync. */
    async function meetOn(day: number) {
      const { one, two, recipeId, exchange } = household();
      const x = pick(one, recipeId);
      send(one);
      const y = pick(one, recipeId);
      send(one);
      exchange();
      const start = now();
      await expire(one);
      setTime(start + day * DAY);
      const deleted = await expire(one);
      expect(recoverPhoto(two.store, x, SPACE, now())).toBe(true);
      exchange();
      return { one, two, recipeId, x, y, deleted };
    }

    it('is the one shown on both, also some days after the 30', async () => {
      for (const day of [29, 31, 36]) {
        const { one, two, recipeId, x, y, deleted } = await meetOn(day);
        expect(deleted).toEqual([]);
        expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([x, x]);
        expect(replacedPhotos(one.store, SPACE).map(({ id }) => id)).toEqual([y]);
      }
    });

    it('is gone after 37, and the other one can be recovered on both', async () => {
      const { one, two, recipeId, x, y, deleted } = await meetOn(37.1);
      expect(deleted).toEqual([x]);
      expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([undefined, undefined]);
      for (const { store } of [one, two]) {
        expect(photosToRecover(replacedPhotos(store, SPACE), now()).map(({ id }) => id)).toEqual([
          y,
        ]);
      }
      expect(recoverPhoto(one.store, y, SPACE, now())).toBe(true);
      expect(shownOn(one, recipeId)).toBe(y);
    });
  });

  it('stays if it was recovered, or on a device that left its space', async () => {
    const { store, look, old, shown } = await setUp();
    await look(0);
    expect(await look(40, { space: undefined })).toEqual([]);
    recoverPhoto(store, old, SPACE, now());
    expect(await look(41)).toEqual([]);
    expect(store.getRowIds('recipePhotos').sort()).toEqual([old, shown].sort());
  });

  it('stays if saving brings its recovery from another tab, and so does one replaced just then', async () => {
    const { store, storage, texts, old, shown } = await setUp();
    const memory = {
      getItem: (key: string) => texts.get(key) ?? null,
      setItem: (key: string, text: string) => void texts.set(key, text),
    };
    let day = 0;
    const start = now();
    const readClock = () => ({ now: start + day * DAY, space: SPACE });
    await deleteExpiredPhotos({ store, storage, memory, readClock });
    day = 40;
    const save = async () => recoverPhoto(store, old, SPACE, now());
    const options = { store, storage: { merge: storage.merge, save }, memory, readClock };
    expect(await deleteExpiredPhotos(options)).toEqual([]);
    expect(replacedPhotos(store, SPACE).map(({ id }) => id)).toEqual([shown]);
    expect(store.getRowIds('recipePhotos').sort()).toEqual([old, shown].sort());
  });

  it('is not looked for if there is none', async () => {
    const { store, storage } = await openDevice();
    const memory = { getItem: jest.fn(() => null), setItem: jest.fn() };
    const readClock = () => ({ now: now(), space: SPACE });
    expect(await deleteExpiredPhotos({ store, storage, memory, readClock })).toEqual([]);
    expect(memory.setItem).not.toHaveBeenCalledWith(PHOTO_CLOCK_KEY, expect.anything());
  });

  it('is deleted once on every device, and wins over one that did not know', async () => {
    const { store, look, old, recipeId, shown } = await setUp();
    const server = newServer();
    const one: Device = { store, relay: createRelay(undefined, SPACE) };
    const two = newDevice();
    syncAll(server, one, two);
    await look(0);
    await look(38);
    syncAll(server, one, two);
    expect(two.store.getRowIds('recipePhotos')).toEqual([shown]);
    expect(shownOn(two, recipeId)).toBe(shown);
    expect(old).not.toBe(shown);
  });
});

/** The device leaves its space for another, and takes all that it has. */
function move(device: Device, spaceId: string) {
  device.relay = createRelay(undefined, spaceId);
}

const rowsIn = (relay: Relay) => Object.keys(allRows(relay)).sort();
const allRows = (relay: Relay) => relay.getMergeableContent()[0][0].recipePhotos?.[0] ?? {};

describe('a device that goes to another space', () => {
  const NEXT = 'space-2';

  async function moved(change?: (device: Device, recipeId: string) => void) {
    const { one, recipeId, exchange } = household();
    const old = pick(one, recipeId);
    send(one);
    const current = pick(one, recipeId);
    send(one);
    exchange();
    change?.(one, recipeId);
    move(one, NEXT);
    const server = newServer();
    sync(server, one);
    return { one, recipeId, server, old, current };
  }

  it('says nothing of a photo until the new space has it, and sends it again', async () => {
    const { one, recipeId, server, current } = await moved();
    expect(server.getRowIds('recipes')).toEqual([recipeId]);
    expect(rowsIn(server)).toEqual([]);
    const waiting = photosToSend(one.store, NEXT, now());
    expect(waiting.map(({ photoId }) => photoId)).toEqual([current]);
    expect(photoToShow(one.store, recipeId, NEXT)?.kind).toBe('local');
    waiting.forEach((photo) => photoSent(one.store, photo, NEXT, now()));
    sync(server, one);
    expect(rowsIn(server)).toEqual([current]);
    expect(photosToSend(one.store, NEXT, now())).toEqual([]);
    expect(replacedPhotos(one.store, NEXT)).toEqual([]); // The other one stayed in the old space.
    const two = newDevice();
    move(two, NEXT);
    sync(server, two);
    expect(photoToShow(two.store, recipeId, NEXT)).toEqual({ kind: 'remote', photoId: current });
  });

  it('can not recover there a photo that is not there', async () => {
    const { one, recipeId, old, current } = await moved();
    expect(recoverPhoto(one.store, old, NEXT, now())).toBe(false);
    expect(photosToSend(one.store, NEXT, now()).map(({ photoId }) => photoId)).toEqual([current]);
    expect(photoToShow(one.store, recipeId, NEXT)?.kind).toBe('local');
  });

  it('does not tell the new space of a photo taken away before it moved', async () => {
    const { one, recipeId, server } = await moved((device, id) => {
      updateRecipe(device.store, id, pastaInput(), deps);
      removePhotos(device.store, id, now());
    });
    expect(rowsIn(server)).toEqual([]);
    expect(photosToSend(one.store, NEXT, now())).toEqual([]);
    expect(photoToShow(one.store, recipeId, NEXT)).toBeUndefined();
  });

  it('tells of deletions of photos that are there, and never of the others', async () => {
    const { one, server, old, current } = await moved();
    photosToSend(one.store, NEXT, now()).forEach((p) => photoSent(one.store, p, NEXT, now()));
    sync(server, one);
    one.store.delRow('recipePhotos', current);
    one.store.delRow('recipePhotos', old);
    sync(server, one);
    expect(rowsIn(server)).toEqual([current]);
    expect(server.getRowIds('recipePhotos')).toEqual([]);
  });

  /** `one` still has its own photo, and another device picked a later one, which only the old space has. */
  function leftBehind() {
    const { one, two, recipeId, exchange } = household();
    const mine = pick(one, recipeId);
    send(one);
    exchange();
    const theirs = pick(two, recipeId);
    send(two);
    exchange();
    return { one, two, recipeId, exchange, mine, theirs };
  }

  it('has its own photo there if the later one stayed behind, until that one comes', () => {
    const { one, two, recipeId, mine, theirs } = leftBehind();
    expect(photoToShow(one.store, recipeId, SPACE)).toMatchObject({ photoId: theirs });
    for (const spaceId of [NEXT, undefined]) {
      expect(photoToShow(one.store, recipeId, spaceId)?.kind).toBe('local');
    }
    const server = newServer();
    const sendTo = (device: Device) =>
      photosToSend(device.store, NEXT, now()).forEach((photo) =>
        photoSent(device.store, photo, NEXT, now()),
      );
    move(one, NEXT);
    sendTo(one);
    sync(server, one);
    expect(server.getCell('recipePhotos', mine, 'replacedAt')).toBeNull();
    move(two, NEXT);
    sync(server, two);
    sendTo(two);
    for (let round = 0; round < 3; round++) {
      syncAll(server, one, two);
      [one, two].forEach(({ store }) => settlePhotos(store, NEXT));
    }
    expect(photoToShow(one.store, recipeId, NEXT)).toMatchObject({ photoId: theirs });
    expect(photoToShow(two.store, recipeId, NEXT)?.kind).toBe('local');
    expect(replacedPhotos(two.store, NEXT).map(({ id }) => id)).toEqual([mine]);
  });

  it('does not get back one that somebody took away', () => {
    const { one, two, recipeId, exchange, mine } = leftBehind();
    updateRecipe(two.store, recipeId, pastaInput(), deps);
    removePhotos(two.store, recipeId, now());
    exchange();
    move(one, NEXT);
    expect(photoToShow(one.store, recipeId, NEXT)).toBeUndefined();
    const [photo] = photosToSend(one.store, NEXT, now());
    if (photo === undefined) throw new Error('No photo');
    photoSent(one.store, photo, NEXT, now());
    expect(replacedPhotos(one.store, NEXT).map(({ id }) => id)).toEqual([mine]);
  });

  it('can take its photo away while it goes to the new space', () => {
    const { one, recipeId } = household();
    const id = pick(one, recipeId);
    send(one);
    const [photo] = photosToSend(one.store, NEXT, now());
    if (photo === undefined) throw new Error('No photo');
    updateRecipe(one.store, recipeId, pastaInput(), deps);
    photoSent(one.store, photo, NEXT, now());
    expect(photoToShow(one.store, recipeId, NEXT)).toBeUndefined();
    expect(replacedPhotos(one.store, NEXT).map((replaced) => replaced.id)).toEqual([id]);
  });

  it('keeps the rows out also when nobody says which space it is', () => {
    const { one, recipeId } = household();
    pick(one, recipeId);
    send(one);
    const relay = createRelay();
    copyToRelay(one.store, relay);
    expect(rowsIn(relay)).toEqual([]);
    one.store.delTable('photoPlaces');
    copyToRelay(one.store, relay);
    expect(rowsIn(relay)).toEqual([]);
  });

  it('tells also of a photo that is there and went with its recipe before the space was', () => {
    const { one, recipeId } = household();
    const id = pick(one, recipeId);
    send(one);
    moveToRecentlyDeleted(one.store, recipeId, now);
    applyStamped(one.store, deleteMarkedRecipes(one.store, [recipeId]));
    for (const [spaceId, rows] of [
      [SPACE, [id]],
      [NEXT, []],
    ] as const) {
      const relay = createRelay(now() + 1_000, spaceId);
      copyToRelay(one.store, relay);
      expect(rowsIn(relay)).toEqual(rows);
      expect(relay.getRowIds('recipePhotos')).toEqual([]);
    }
  });
});

describe('the date of a pick', () => {
  /** A photo that waits to go up, picked with a clock that is wrong, and one to recover. */
  function waiting(error: number) {
    const { one, recipeId } = household();
    const old = pick(one, recipeId);
    send(one);
    pick(one, recipeId);
    send(one);
    const id = newPhoto();
    const wrong: Deps = { ...deps, now: () => now() + error };
    updateRecipe(one.store, recipeId, pastaInput({ photoUri: `photo:${id}` }), wrong);
    return { one, recipeId, old, id };
  }

  it('does not make a recovery lose to a photo that waits, with a clock ahead', () => {
    const { one, recipeId, old, id } = waiting(YEAR);
    expect(recoverPhoto(one.store, old, SPACE, now())).toBe(true);
    expect(shownOn(one, recipeId)).toBe(old);
    send(one);
    expect(shownOn(one, recipeId)).toBe(old);
    expect(replacedPhotos(one.store, SPACE).map((photo) => photo.id)).toContain(id);
  });

  it('is later for a recovery than for a photo that waits, also at the same moment', () => {
    const { one, recipeId } = household();
    const old = pick(one, recipeId);
    send(one);
    pick(one, recipeId);
    send(one);
    // With the same date, this one would win by its id.
    pick(one, recipeId, '00000000-0000-4000-8000-000000000000');
    const time = one.store.getCell('recipes', recipeId, 'photoPickedAt') ?? 0;
    expect(recoverPhoto(one.store, old, SPACE, time)).toBe(true);
    send(one);
    expect(shownOn(one, recipeId)).toBe(old);
  });

  it('does not make a new pick lose, with a clock that went back', () => {
    const { one, recipeId, id } = waiting(-YEAR);
    expect(shownOn(one, recipeId)).toBe(id);
    send(one);
    expect(shownOn(one, recipeId)).toBe(id);
  });

  it('is corrected as soon as the time of the server is known', () => {
    const { one, recipeId } = waiting(YEAR);
    const time = now();
    capPickDates(one.store, time);
    expect(one.store.getCell('recipes', recipeId, 'photoPickedAt')).toBe(time);
    capPickDates(one.store, time + DAY);
    expect(one.store.getCell('recipes', recipeId, 'photoPickedAt')).toBe(time);
  });

  it('can not win for ever, if a row has one that makes no sense', () => {
    for (const pickedAt of [1e300, Number.MAX_SAFE_INTEGER]) {
      const { one, two, recipeId, exchange } = household();
      const id = pick(one, recipeId);
      photoSent(one.store, { photoId: id, recipeId, pickedAt }, SPACE, now());
      exchange();
      const later = pick(two, recipeId);
      send(two);
      exchange();
      expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([later, later]);
    }
  });

  it('is told apart by the id if two are the same, on every device', () => {
    for (const isTurned of [false, true]) {
      const { one, two, recipeId, exchange } = household();
      const ids = [newPhoto(), newPhoto()];
      const [here = '', there = ''] = isTurned ? [...ids].reverse() : ids;
      pick(one, recipeId, here);
      pick(two, recipeId, there);
      const pickedAt = now();
      photoSent(one.store, { photoId: here, recipeId, pickedAt }, SPACE, now());
      photoSent(two.store, { photoId: there, recipeId, pickedAt }, SPACE, now());
      exchange();
      expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([ids[0], ids[0]]);
    }
  });
});

describe('a clock that is behind and stays so', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;

  /** `behind` is how wrong the clock is, and the first photo went up `before` the second one. */
  const CASES = [
    { name: '3 minutes', behind: 3 * MINUTE, before: MINUTE },
    { name: '10 minutes', behind: 10 * MINUTE, before: MINUTE },
    { name: 'an hour', behind: HOUR, before: 30 * MINUTE },
    { name: 'a day', behind: DAY, before: 2 * HOUR },
  ];

  /** A household with a third device, whose clock can go wrong, and does its copies as the app. */
  function withSlow() {
    const { server, one, two, recipeId, exchange } = household();
    setTime(now() + 2 * DAY); // The recipe is from long before.
    const clock = { behind: 0 };
    const slowNow = () => now() - clock.behind;
    const slow: Device = {
      store: createAppStore(undefined, slowNow),
      relay: createRelay(undefined, SPACE),
    };
    const exchangeAll = () => {
      for (let round = 0; round < 3; round++) {
        exchange();
        copyToRelay(slow.store, slow.relay, now());
        slow.relay.merge(server);
        copyFromRelay(slow.relay, slow.store, slowNow());
        noteArrivedPhotos(slow.store, slow.relay);
        settleAll(slow);
      }
    };
    exchangeAll();
    return {
      ...{ one, two, slow, recipeId, exchangeAll },
      /** Opens the app with the clock wrong. While it is open, a store never goes back in time. */
      async goBack(ms: number) {
        clock.behind = ms;
        const { text } = exportContent(slow.store);
        slow.store = createAppStore(undefined, slowNow);
        await mergeContent(slow.store, text);
        slow.relay = createRelay(undefined, SPACE);
      },
      /** The date is of this device's clock, and what goes up has the server's. */
      pickSlow() {
        const id = newPhoto();
        const photoUri = `photo:${id}`;
        updateRecipe(slow.store, recipeId, pastaInput({ photoUri }), { ...deps, now: slowNow });
        send(slow);
        return id;
      },
      shown: () => [slow, one, two].map((device) => shownOn(device, recipeId)),
    };
  }

  describe.each(CASES)('by $name', ({ behind, before }) => {
    it.each(['this device', 'another one'])(
      'shows on all the photo just picked, over one of %s',
      async (from) => {
        const { one, two, slow, goBack, recipeId, exchangeAll, pickSlow, shown } = withSlow();
        const isOwn = from === 'this device';
        const first = isOwn ? pickSlow() : pick(one, recipeId);
        send(one);
        exchangeAll();
        await goBack(behind);
        setTime(now() + before);
        const second = pickSlow();
        expect(shownOn(slow, recipeId)).toBe(second);
        exchangeAll();
        expect(shown()).toEqual([second, second, second]);
        expect(replacedPhotos(two.store, SPACE).map(({ id }) => id)).toEqual([first]);
        // Nor does it win for ever. What others do comes here once this clock gets to it.
        setTime(now() + MINUTE);
        const third = pick(two, recipeId);
        send(two);
        exchangeAll();
        setTime(now() + behind);
        exchangeAll();
        expect(shown()).toEqual([third, third, third]);
      },
    );
  });

  it('still takes nothing else from the future', () => {
    const store = createAppStore(undefined, () => now() - HOUR);
    const recipeId = addRecipe(store, pastaInput({ photoUri: `photo:${newPhoto()}` }), deps);
    send({ store });
    const title = store.getCell('recipes', recipeId, 'title');
    applyStamped(store, { recipes: { [recipeId]: { title: ['Otro', timeOf(now())] } } });
    expect(store.getCell('recipes', recipeId, 'title')).toBe(title);
    // And what it writes itself has the time of its own clock.
    updateRecipe(store, recipeId, pastaInput({ title: 'Mole' }), deps);
    const { recipes } = allCells(store, { recipes: { [recipeId]: true } });
    expect(msOf(recipes?.[recipeId]?.title?.[1] ?? '')).toBeLessThan(now() - HOUR + MINUTE);
  });
});

describe('a photo that is told again', () => {
  /** A recipe with a photo that went up. */
  function sent() {
    const { one, recipeId } = household();
    const old = pick(one, recipeId);
    const [photo] = photosToSend(one.store, SPACE, now());
    if (photo === undefined) throw new Error('No photo');
    photoSent(one.store, photo, SPACE, now());
    return { ...one, recipeId, old, photo };
  }
  const replacedAtOf = (store: Device['store'], id: string) =>
    store.getCell('recipePhotos', id, 'replacedAt');

  it('does not take away again one that was recovered after the person took it away', () => {
    const { store, recipeId, old, photo } = sent();
    updateRecipe(store, recipeId, pastaInput(), deps);
    removePhotos(store, recipeId, now());
    expect(recoverPhoto(store, old, SPACE, now())).toBe(true);
    // This device has no copy of it, and the server says once more that it has it.
    expect(store.getCell('recipes', recipeId, 'photoUri')).toBe('');
    photoSent(store, photo, SPACE, now());
    expect(replacedAtOf(store, old)).toBeNull();
    expect(shownOn({ store }, recipeId)).toBe(old);
  });

  it('stays replaced by a later one of the same space', () => {
    const { store, recipeId, old, photo } = sent();
    pick({ store }, recipeId);
    send({ store });
    const later = shownOn({ store }, recipeId);
    const replacedAt = replacedAtOf(store, old);
    expect(replacedAt).not.toBeNull();
    // Without a place, as in a space where it wasn't until now.
    store.delRow('photoPlaces', old);
    photoSent(store, photo, SPACE, now());
    expect(replacedAtOf(store, old)).toBe(replacedAt);
    expect(shownOn({ store }, recipeId)).toBe(later);
  });
});

it("stamps a photo with the server's time, whatever this clock says", () => {
  for (const error of [YEAR, 60 * 60_000, -60_000, -60 * 60_000, -YEAR]) {
    const store = createAppStore(undefined, () => now() + error);
    const recipeId = addRecipe(store, pastaInput(), deps);
    const time = now();
    const photo = { photoId: newPhoto(), recipeId, pickedAt: time };
    photoSent(store, photo, SPACE, time);
    expect(store.hasRow('recipePhotos', photo.photoId)).toBe(true);
    const row = { recipePhotos: { [photo.photoId]: true } } as const;
    const stamps = Object.values(allCells(store, row).recipePhotos?.[photo.photoId] ?? {});
    expect(stamps.map((stamp) => msOf(stamp?.[1] ?? ''))).toEqual([time, time, time]);
  }
});

it('does not bring back a photo of a recipe that is recently deleted', () => {
  const { one, recipeId } = household();
  const old = pick(one, recipeId);
  send(one);
  pick(one, recipeId);
  send(one);
  moveToRecentlyDeleted(one.store, recipeId, now);
  expect(recoverPhoto(one.store, old, SPACE, now())).toBe(false);
});

it('recovers and takes away photos also with a clock that is a year behind', () => {
  const store = createAppStore(undefined, () => now() - YEAR);
  const recipeId = addRecipe(store, pastaInput(), deps);
  const old = pick({ store }, recipeId);
  send({ store });
  const id = pick({ store }, recipeId);
  send({ store });
  expect(recoverPhoto(store, old, SPACE, now())).toBe(true);
  expect(shownOn({ store }, recipeId)).toBe(old);
  updateRecipe(store, recipeId, pastaInput(), deps);
  removePhotos(store, recipeId, now());
  expect(shownOn({ store }, recipeId)).toBeUndefined();
  expect(
    replacedPhotos(store, SPACE)
      .map((photo) => photo.id)
      .sort(),
  ).toEqual([old, id].sort());
});

it('does not delete a photo that is current, even if asked to', () => {
  const { one, recipeId } = household();
  const old = pick(one, recipeId);
  send(one);
  const current = pick(one, recipeId);
  send(one);
  applyStamped(one.store, deleteReplacedPhotos(one.store, [old, current]));
  expect(one.store.getRowIds('recipePhotos')).toEqual([current]);
});

describe('a photo that was replaced before it went up', () => {
  const waitingIds = ({ store }: Pick<Device, 'store'>) => store.getRowIds('photosWaiting');
  const change = (device: Device, recipeId: string, photoUri: string, shownUri: string) =>
    rememberUnsent(device.store, recipeId, { spaceId: SPACE, shownUri, now: now() }, () => {
      updateRecipe(device.store, recipeId, pastaInput({ photoUri }), deps);
    });

  it('still goes up, as a replaced one, and its file stays until then', () => {
    const { one, two, recipeId, exchange, server } = household();
    const first = pick(one, recipeId);
    const second = newPhoto();
    change(one, recipeId, `photo:${second}`, `photo:${first}`);
    expect(isPhotoUsed(one.store, `photo:${first}`)).toBe(true);
    exchange();
    expect(JSON.stringify(server.getMergeableContent())).not.toContain('photosWaiting');
    expect(send(one).map(({ photoId }) => photoId)).toEqual([second, first]);
    expect(waitingIds(one)).toEqual([]);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([second, second]);
    expect(replacedPhotos(two.store, SPACE).map(({ id }) => id)).toEqual([first]);
  });

  it('goes up as taken away if the recipe has none now', () => {
    const { one, two, recipeId, exchange } = household();
    const first = pick(one, recipeId);
    change(one, recipeId, '', `photo:${first}`);
    send(one);
    exchange();
    expect(shownOn(two, recipeId)).toBeUndefined();
    expect(replacedPhotos(two.store, SPACE).map(({ id }) => id)).toEqual([first]);
  });

  it('does not come back over the one of another device, although it was picked later', () => {
    const { one, two, recipeId, exchange } = household();
    const other = pick(two, recipeId);
    send(two);
    const first = pick(one, recipeId);
    change(one, recipeId, '', `photo:${first}`); // It never went up.
    exchange();
    expect(shownOn(one, recipeId)).toBe(other);
    // It is downloaded, so the recipe has a photo here.
    keepDownloaded(one.store, recipeId, { photoId: other, photoUri: `photo:${other}` }, SPACE);
    expect(send(one).map(({ photoId }) => photoId)).toEqual([first]);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([other, other]);
    expect(replacedPhotos(two.store, SPACE).map(({ id }) => id)).toEqual([first]);
  });

  it('makes way for the one of another device that is shown, also in a new space', () => {
    const { one, two, recipeId, exchange } = household();
    const own = pick(one, recipeId); // It never went up.
    const other = pick(two, recipeId);
    send(two);
    exchange();
    expect(shownOn(one, recipeId)).toBe(other);
    keepDownloaded(one.store, recipeId, { photoId: other, photoUri: `photo:${other}` }, SPACE);
    expect(one.store.getCell('recipes', recipeId, 'photoUri')).toBe(`photo:${other}`);
    expect(isPhotoUsed(one.store, `photo:${own}`)).toBe(true);
    for (const photo of photosToSend(one.store, 'space-2', now())) {
      photoSent(one.store, photo, 'space-2', now());
    }
    expect(photoToShow(one.store, recipeId, 'space-2')).toEqual({
      kind: 'local',
      photoUri: `photo:${other}`,
    });
    expect(replacedPhotos(one.store, 'space-2').map(({ id }) => id)).toEqual([own]);
  });

  it('is never set aside if the person picked it last', () => {
    const { one, two, recipeId, exchange } = household();
    const other = pick(two, recipeId);
    send(two);
    exchange();
    const own = pick(one, recipeId);
    keepDownloaded(one.store, recipeId, { photoId: other, photoUri: `photo:${other}` }, SPACE);
    expect(one.store.getCell('recipes', recipeId, 'photoUri')).toBe(`photo:${own}`);
    expect(waitingIds(one)).toEqual([]);
  });

  it('is not remembered if the space has it', () => {
    const { one, recipeId } = household();
    const first = pick(one, recipeId);
    send(one);
    change(one, recipeId, `photo:${newPhoto()}`, `photo:${first}`);
    expect(waitingIds(one)).toEqual([]);
  });
});

it('keeps in a new space a photo that is deleted for good in the one of before', () => {
  const { one, recipeId } = household();
  const [old, next] = [pick(one, recipeId), newPhoto()];
  send(one);
  // Another device replaces it there, and this one leaves with that known.
  photoSent(one.store, { photoId: next, recipeId, pickedAt: now() }, SPACE, now());
  const deletion = deleteReplacedPhotos(one.store, [old]);
  expect(Object.keys(deletion.recipePhotos ?? {})).toEqual([old]);
  for (const photo of photosToSend(one.store, 'space-2', now())) {
    photoSent(one.store, photo, 'space-2', now());
  }
  expect(one.store.getCell('recipePhotos', old, 'replacedAt')).toBeNull();
  applyStamped(one.store, deletion);
  expect(one.store.getRow('recipePhotos', old)).toMatchObject({ recipeId, replacedAt: null });
});
