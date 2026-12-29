import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AppStore } from '@/store/create-store';
import { deleteMarkedRecipes } from '@/store/deletion-rule';
import { mergeChanges } from '@/store/mergeable-content';
import {
  deleteReplacedPhotos,
  photoSent,
  photosToSend,
  recoverPhoto,
  removePhotos,
} from '@/store/recipe-photos';
import { addRecipe, deleteRecipe } from '@/store/recipes';
import { filesOf } from '../src/photos/bucket';
import { SPACE, SYNCED, until } from './device';
import { recipe } from './recipes';
import { useSpaces } from './spaces';

/** The app's own deletions, on the real room, with the real D1 and R2 of Cloudflare's local runtime. */

const { worker, readLogs, addDevice, untilEqual, inspect } = useSpaces();

type Device = Awaited<ReturnType<typeof addDevice>>;

const bucket = async () => (await worker.getEnv()).PHOTOS;

/** The photos that have both files in R2, and those that D1 has. */
async function photosOf({ room: { name } }: Device) {
  const { DB } = await worker.getEnv();
  const { results } = await DB.prepare(
    "SELECT photo_id FROM photos WHERE space_id = ? AND state = 'stored' ORDER BY photo_id",
  )
    .bind(name)
    .all();
  const { objects } = await (await bucket()).list({ prefix: `${name}/` });
  const files = objects.map(({ key }: { key: string }) => key).sort();
  const ids = results.map((row: { photo_id: string }) => row.photo_id);
  return { ids, files };
}

/** As a whole upload leaves it. */
async function upload({ room: { name } }: Device, photoId: string) {
  const { DB } = await worker.getEnv();
  await DB.prepare("INSERT INTO photos VALUES (?, ?, 1, 'stored', 0, '', 1)")
    .bind(name, photoId)
    .run();
  for (const key of Object.values(filesOf(name, photoId))) {
    await (await bucket()).put(key, 'photo');
  }
}

async function addWithPhoto(device: Device, title: string) {
  const photoId = randomUUID();
  const id = addRecipe(device.store, recipe({ title, photoUri: `photo:${photoId}` }));
  await upload(device, photoId);
  const now = Date.now();
  photosToSend(device.store, SPACE, now).forEach((photo) =>
    photoSent(device.store, photo, SPACE, now),
  );
  return { id, photoId };
}

const untilOnly = (device: Device, ...photoIds: string[]) =>
  until(async () => {
    const ids = [...photoIds].sort();
    const files = ids.flatMap((id) => Object.values(filesOf(device.room.name, id))).sort();
    expect(await photosOf(device)).toEqual({ ids, files });
  });

const merge = (store: AppStore, changes: Parameters<typeof mergeChanges>[1]) =>
  mergeChanges(store, changes);

it('deletes the photo of a recipe that is really deleted, and nothing before', async () => {
  const one = await addDevice();
  const [soup, mole, rice] = [
    await addWithPhoto(one, 'Sopa'),
    await addWithPhoto(one, 'Mole'),
    await addWithPhoto(one, 'Arroz'),
  ];
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  one.store.setCell('recipes', soup.id, 'deletedAt', Date.now());
  removePhotos(one.store, mole.id, Date.now());
  await untilEqual(one, two);
  await untilOnly(one, soup.photoId, mole.photoId, rice.photoId);

  merge(one.store, deleteMarkedRecipes(one.store, [soup.id])); // «Eliminar para siempre».
  await untilOnly(one, mole.photoId, rice.photoId);
  merge(two.store, deleteReplacedPhotos(two.store, [mole.photoId])); // Its days are over.
  await untilOnly(one, rice.photoId);
  deleteRecipe(two.store, rice.id);
  await untilOnly(one);
  await untilEqual(one, two);
});

it('keeps the photo that someone recovers, also after the room slept', async () => {
  const one = await addDevice();
  const { id, photoId } = await addWithPhoto(one, 'Sopa');
  const other = await addWithPhoto(one, 'Mole');
  await untilEqual(one);
  removePhotos(one.store, id, Date.now());
  await untilEqual(one);
  one.close();
  await worker.evictDurableObject('SYNC_SPACE', one.room);
  const two = await addDevice({ code: one.code });
  await until(() => expect(two.state).toEqual(SYNCED));
  expect(recoverPhoto(two.store, photoId, SPACE, Date.now())).toBe(true);
  deleteRecipe(two.store, other.id);
  await untilOnly(two, photoId);
  await inspect(`ring/${two.room.name}`, { method: 'POST' });
  await untilEqual(two);
  await untilOnly(two, photoId);
});

describe('a deletion that fails', () => {
  /** D1 refuses to mark any photo until it is told to stop. */
  async function failToMark() {
    const { DB } = await worker.getEnv();
    await DB.prepare(
      `CREATE TRIGGER refuse BEFORE UPDATE ON photos WHEN NEW.state = 'leaving'
       BEGIN SELECT RAISE(ABORT, 'Not now'); END`,
    ).run();
    return () => DB.prepare('DROP TRIGGER refuse').run();
  }

  async function withPhotoLeft() {
    const one = await addDevice();
    const soup = await addWithPhoto(one, 'Sopa');
    const mole = await addWithPhoto(one, 'Mole');
    await untilEqual(one);
    const stopFailing = await failToMark();
    try {
      deleteRecipe(one.store, soup.id);
      await until(() => expect(readLogs()).toContain('Could not delete all the photos'));
    } finally {
      await stopFailing();
    }
    await untilEqual(one);
    await untilOnly(one, soup.photoId, mole.photoId); // Nobody tries again by itself.
    return { one, mole };
  }

  it('is done when the next device connects', async () => {
    const { one, mole } = await withPhotoLeft();
    await addDevice({ code: one.code });
    await untilOnly(one, mole.photoId);
  });

  it('is done when the alarm rings, if a device stays connected', async () => {
    const { one, mole } = await withPhotoLeft();
    await inspect(`ring/${one.room.name}`, { method: 'POST' });
    await untilOnly(one, mole.photoId);
  });
});
