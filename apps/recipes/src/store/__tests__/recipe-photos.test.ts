import { openDevice } from '@/lib/backup/__tests__/backup-helpers';

import { createAppStore } from '../create-store';
import { deleteExpiredPhotos, PHOTO_CLOCK_KEY } from '../delete-expired';
import type { ClockReading } from '../deletion-clock';
import { deleteMarkedRecipes } from '../deletion-rule';
import { allCells, applyStamped } from '../mergeable-stamps';
import { moveToRecentlyDeleted } from '../recently-deleted';
import {
  photosToSend,
  type PhotoToSend,
  photoSent,
  photoToShow,
  recoverPhoto,
  removePhotos,
  replacedPhotos,
  settlePhotos,
} from '../recipe-photos';
import { addRecipe, deleteRecipe, updateRecipe } from '../recipes';
import { createFirstRelay, createRelay } from '../relay';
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
  const photos = photosToSend(store, serverNow);
  photos.forEach((photo) => photoSent(store, photo, serverNow));
  return photos;
}

/** The id of the photo that a device shows. */
function shownOn({ store }: Pick<Device, 'store'>, recipeId: string): string | undefined {
  const shown = photoToShow(store, recipeId, now());
  return shown?.kind === 'local' ? idIn(shown.photoUri) : shown?.photoId;
}

const settleAll = (...devices: Device[]) => devices.forEach(({ store }) => settlePhotos(store));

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
      expect(photoToShow(store, id)).toEqual(
        photoUri === '' ? undefined : { kind: 'local', photoUri },
      );
    }
    const before = store.getMergeableContentHashes();
    settlePhotos(store);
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
    const [photo, ...others] = photosToSend(store, now());
    expect(others.map((other) => other.recipeId)).toEqual([deleted]);
    expect(photo).toMatchObject({ photoId: id, recipeId, photoUri: `photo:${id}.jpg` });
    expect(Math.abs((photo?.pickedAt ?? 0) - pickedAt)).toBeLessThan(MOMENT);
    send({ store });
    expect(photosToSend(store, now())).toEqual([]);
    expect(photoToShow(store, recipeId)).toEqual({ kind: 'local', photoUri: `photo:${id}.jpg` });
  });

  it('keeps the date of its pick after other edits', () => {
    const { store } = newDevice();
    const photoUri = `photo:${newPhoto()}`;
    const id = addRecipe(store, pastaInput({ photoUri }), deps);
    const [before] = photosToSend(store, now());
    updateRecipe(store, id, pastaInput({ title: 'Otro', photoUri }), deps);
    expect(photosToSend(store, now())).toEqual([before]);
  });

  it('can be told of twice, also once it was deleted', () => {
    const { one, recipeId } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, now());
    if (photo === undefined) throw new Error('No photo');
    photoSent(one.store, photo, now());
    const before = one.store.getMergeableContentHashes();
    photoSent(one.store, photo, now());
    expect(one.store.getMergeableContentHashes()).toEqual(before);
    one.store.delRow('recipePhotos', photo.photoId);
    photoSent(one.store, photo, now());
    expect(one.store.getRowIds('recipePhotos')).toEqual([]);
  });

  it('can be recovered if the person took it away while it was going up', () => {
    const { one, two, recipeId, exchange } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, now());
    if (photo === undefined) throw new Error('No photo');
    updateRecipe(one.store, recipeId, pastaInput(), deps);
    photoSent(one.store, photo, now());
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([undefined, undefined]);
    expect(replacedPhotos(two.store).map(({ id }) => id)).toEqual([photo.photoId]);
  });

  it('goes away with a recipe that was deleted while it was going up, and leaves its id', () => {
    const { one, two, server, recipeId, exchange } = household();
    pick(one, recipeId);
    const [photo] = photosToSend(one.store, now());
    if (photo === undefined) throw new Error('No photo');
    deleteRecipe(two.store, recipeId);
    exchange();
    photoSent(one.store, photo, now());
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
      expect(photosToSend(late.store, now())).toHaveLength(1);
      send(late);
      exchange();
      for (const device of [one, two]) {
        expect(shownOn(device, recipeId)).toBe(second);
        expect(replacedPhotos(device.store).map(({ id }) => id)).toEqual([first]);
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
    const [here] = replacedPhotos(one.store);
    expect(replacedPhotos(two.store)).toEqual([here]);
    expect(Math.abs((here?.replacedAt ?? 0) - uploadedAt)).toBeLessThan(MOMENT);
  });

  it('brings one back, and that is the one shown on both', () => {
    const { one, two, recipeId, exchange } = household();
    const first = pick(one, recipeId);
    send(one);
    const second = pick(one, recipeId);
    send(one);
    exchange();
    expect(recoverPhoto(two.store, second, now())).toBe(false); // It wasn't replaced.
    expect(recoverPhoto(two.store, first, now())).toBe(true);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([first, first]);
    expect(replacedPhotos(one.store).map(({ id }) => id)).toEqual([second]);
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
    settlePhotos(one.store); // This one says that the old one was replaced…
    expect(recoverPhoto(one.store, old, now())).toBe(true); // …and brings it back.
    sync(server, three); // It sees both as current, later.
    settlePhotos(three.store);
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
    recoverPhoto(one.store, id, now());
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
      relay: createRelay(),
    };
    sync(server, wrong);
    before?.(wrong);
    clock.error = error;
    const id = pick(wrong, recipeId);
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
    const [photo] = photosToSend(one.store, now());
    const seen = pick(two, recipeId);
    send(two);
    if (photo === undefined) throw new Error('No photo');
    const uploadedAt = now();
    photoSent(one.store, { ...photo, pickedAt: uploadedAt - YEAR }, uploadedAt);
    exchange();
    expect(shownOn(one, recipeId)).toBe(seen);
    const [replaced] = replacedPhotos(two.store);
    expect(replaced?.id).toBe(photo.photoId);
    // Its 30 days are from now and not from a year ago.
    expect((replaced?.replacedAt ?? 0) - uploadedAt).toBeGreaterThan(-MOMENT);
  });

  it('cannot make a date from the future win for ever, wherever it came from', () => {
    const { one, two, recipeId, exchange } = household();
    const id = pick(one, recipeId);
    photoSent(one.store, { photoId: id, recipeId, pickedAt: now() + YEAR }, now());
    exchange();
    expect(shownOn(two, recipeId)).toBe(id);
    const later = pick(two, recipeId);
    send(two);
    exchange();
    expect([shownOn(one, recipeId), shownOn(two, recipeId)]).toEqual([later, later]);
    recoverPhoto(one.store, id, now());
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
    two.relay = createFirstRelay();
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
    const look = (day: number, from: Partial<ClockReading> = { space: 'one' }) => {
      const reading = { now: start + day * DAY, ...from };
      return deleteExpiredPhotos({ store, storage, memory, readClock: () => reading });
    };
    return { ...device, recipeId, old: old?.photoId ?? '', shown, look, texts };
  }

  it('is deleted after 30 days, and only it', async () => {
    const { store, look, old, shown } = await setUp();
    expect(await look(0)).toEqual([]);
    expect(await look(29.9)).toEqual([]);
    expect(await look(30.1)).toEqual([old]);
    expect(store.getRowIds('recipePhotos')).toEqual([shown]);
  });

  it('stays 30 days counted here too, whatever its date says', async () => {
    const { store, look, old } = await setUp();
    store.setCell('recipePhotos', old, 'replacedAt', now() - YEAR);
    expect(await look(0)).toEqual([]);
    expect(await look(29)).toEqual([]);
    store.setCell('recipePhotos', old, 'replacedAt', now() + YEAR);
    expect(await look(30.1)).toEqual([]); // Another date starts again.
    expect(await look(61)).toEqual([old]);
  });

  it('stays if it was recovered, or on a device that left its space', async () => {
    const { store, look, old, shown } = await setUp();
    await look(0);
    expect(await look(40, { space: undefined })).toEqual([]);
    recoverPhoto(store, old, now());
    expect(await look(41)).toEqual([]);
    expect(store.getRowIds('recipePhotos').sort()).toEqual([old, shown].sort());
  });

  it('is not looked for if there is none', async () => {
    const { store, storage } = await openDevice();
    const memory = { getItem: jest.fn(() => null), setItem: jest.fn() };
    const readClock = () => ({ now: now(), space: 'one' });
    expect(await deleteExpiredPhotos({ store, storage, memory, readClock })).toEqual([]);
    expect(memory.setItem).not.toHaveBeenCalledWith(PHOTO_CLOCK_KEY, expect.anything());
  });

  it('is deleted once on every device, and wins over one that did not know', async () => {
    const { store, look, old, recipeId, shown } = await setUp();
    const server = newServer();
    const one: Device = { store, relay: createRelay() };
    const two = newDevice();
    syncAll(server, one, two);
    await look(0);
    await look(31);
    syncAll(server, one, two);
    expect(two.store.getRowIds('recipePhotos')).toEqual([shown]);
    expect(shownOn(two, recipeId)).toBe(shown);
    expect(old).not.toBe(shown);
  });
});
