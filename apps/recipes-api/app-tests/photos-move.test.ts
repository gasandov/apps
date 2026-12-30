import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { AppStore } from '@/store/create-store';
import {
  deleteReplacedPhotos,
  keepDownloaded,
  photoSent,
  photosToSend,
  photoToShow,
  replacedPhotos,
} from '@/store/recipe-photos';
import { addRecipe, isPhotoUsed, updateRecipe } from '@/store/recipes';
import { mergeChanges } from '@/store/mergeable-content';
import { SPACE, SYNCED, until } from './device';
import { recipe } from './recipes';
import { useSpaces } from './spaces';

/**
 * Moving to another space with the photos (task S8.7), with the real room. Nothing goes to R2 here:
 * `sendPhotos` is what a device does once the server has said that it has each one.
 */

const { addDevice, untilEqual } = useSpaces();
type Device = Awaited<ReturnType<typeof addDevice>>;

const NEXT = 'space-2';
const uriOf = (photoId: string) => `photo:${photoId}`;

function sendPhotos({ store }: Device, spaceId: string): string[] {
  const photos = photosToSend(store, spaceId, Date.now());
  photos.forEach((photo) => photoSent(store, photo, spaceId, Date.now()));
  return photos.map(({ photoId }) => photoId);
}

/** Picks a photo for a recipe, a new one without `id`. */
function pick(store: AppStore, title: string, id?: string) {
  const photoId = randomUUID();
  const input = recipe({ title, photoUri: uriOf(photoId) });
  if (id === undefined) {
    return { photoId, id: addRecipe(store, input) };
  }
  updateRecipe(store, id, input);
  return { photoId, id };
}

/** The id of the photo that a recipe shows, wherever its file is. */
function shownOn({ store }: Device, id: string, spaceId: string): string | undefined {
  const shown = photoToShow(store, id, spaceId);
  return shown?.kind === 'local' ? shown.photoUri.replace('photo:', '') : shown?.photoId;
}

/** The photo that a recipe shows is downloaded, as a device does before it leaves. */
function download({ store }: Device, id: string, photoId: string) {
  keepDownloaded(store, id, { photoId, photoUri: uriOf(photoId) }, SPACE);
  expect(store.getCell('recipes', id, 'photoUri')).toBe(uriOf(photoId));
}

/** The same device in another space: a new one, or that of `code`. */
async function move(from: Device, spaceId: string, code?: string): Promise<Device> {
  const content = from.store.getMergeableContent();
  from.close();
  const moved = await addDevice({
    spaceId,
    code,
    fill: (store) => void store.setMergeableContent(content),
  });
  await until(() => expect(moved.state).toEqual(SYNCED));
  return moved;
}

/** Two devices with a recipe, whose photo both have. */
async function household() {
  const one = await addDevice();
  await until(() => expect(one.state).toEqual(SYNCED));
  const { id, photoId } = pick(one.store, 'Mole');
  sendPhotos(one, SPACE);
  const two = await addDevice({ code: one.code });
  await until(() => expect(two.store.getRowIds('recipePhotos')).toHaveLength(1));
  await untilEqual(one, two);
  download(two, id, photoId);
  return { one, two, id, photoId };
}

it('shows the same photos to all, also to a new device, when two move at different times', async () => {
  const { one, two, id, photoId } = await household();
  const first = await move(one, NEXT);
  expect(sendPhotos(first, NEXT)).toEqual([photoId]);
  await untilEqual(first);
  const later = pick(two.store, 'Pozole'); // In the old space, before it moves too.
  sendPhotos(two, SPACE);
  const second = await move(two, NEXT, first.code);
  // It sends only the one that the new space doesn't have.
  expect(sendPhotos(second, NEXT)).toEqual([later.photoId]);
  const third = await addDevice({ spaceId: NEXT, code: first.code });
  await until(() => expect(third.store.getRowIds('recipePhotos')).toHaveLength(2));
  await untilEqual(first, second, third);
  for (const device of [first, second, third]) {
    expect(shownOn(device, id, NEXT)).toBe(photoId);
    expect(shownOn(device, later.id, NEXT)).toBe(later.photoId);
  }
});

it('takes the photo that was shown, and not one of its own that never went up', async () => {
  const { one, two, id } = await household();
  const own = pick(one.store, 'Mole', id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const shown = pick(two.store, 'Mole', id);
  sendPhotos(two, SPACE);
  await until(() => expect(shownOn(one, id, SPACE)).toBe(shown.photoId));
  download(one, id, shown.photoId);
  const moved = await move(one, NEXT);
  expect(sendPhotos(moved, NEXT).sort()).toEqual([own.photoId, shown.photoId].sort());
  const next = await addDevice({ spaceId: NEXT, code: moved.code });
  await until(() => expect(next.store.getRowIds('recipePhotos')).toHaveLength(2));
  await untilEqual(moved, next);
  expect([shownOn(moved, id, NEXT), shownOn(next, id, NEXT)]).toEqual([
    shown.photoId,
    shown.photoId,
  ]);
  expect(replacedPhotos(next.store, NEXT).map((photo) => photo.id)).toEqual([own.photoId]);
});

it('has the photos again after going back, and brings those picked meanwhile', async () => {
  const { one, two, id, photoId } = await household();
  const moved = await move(one, NEXT);
  sendPhotos(moved, NEXT);
  const changed = pick(moved.store, 'Mole', id);
  sendPhotos(moved, NEXT);
  await untilEqual(moved);
  const back = await move(moved, SPACE, two.code);
  expect(sendPhotos(back, SPACE)).toEqual([changed.photoId]);
  await untilEqual(back, two);
  expect([shownOn(back, id, SPACE), shownOn(two, id, SPACE)]).toEqual([
    changed.photoId,
    changed.photoId,
  ]);
  expect(replacedPhotos(two.store, SPACE).map((photo) => photo.id)).toEqual([photoId]);
});

it('keeps showing its photos while the cloud is full, and sends them once there is room', async () => {
  const { one, id, photoId } = await household();
  const moved = await move(one, NEXT);
  const next = await addDevice({ spaceId: NEXT, code: moved.code });
  await until(() => expect(next.store.getRowIds('recipes')).toEqual([id]));
  await untilEqual(moved, next);
  // Nobody is told of a photo that isn't there, and this device still has it.
  expect(next.store.getRowIds('recipePhotos')).toEqual([]);
  expect(shownOn(moved, id, NEXT)).toBe(photoId);
  expect(photosToSend(moved.store, NEXT, Date.now())).toHaveLength(1);
  sendPhotos(moved, NEXT);
  await until(() => expect(shownOn(next, id, NEXT)).toBe(photoId));
});

it('deletes no file when a device that stayed replaces the photo, and moves later', async () => {
  const { one, two, id, photoId } = await household();
  const first = await move(one, NEXT);
  sendPhotos(first, NEXT);
  await untilEqual(first);
  await new Promise((resolve) => setTimeout(resolve, 5)); // Later than the move.
  const { photoId: newer } = pick(two.store, 'Mole', id);
  sendPhotos(two, SPACE);
  const second = await move(two, NEXT, first.code);
  await untilEqual(first, second);
  // Known limit: until the newer one goes up, the first device shows none.
  expect(shownOn(first, id, NEXT)).toBeUndefined();
  expect(shownOn(second, id, NEXT)).toBe(newer);
  mergeChanges(second.store, deleteReplacedPhotos(second.store, [photoId]));
  await untilEqual(first, second);
  expect(isPhotoUsed(first.store, uriOf(photoId))).toBe(true); // So its file stays.
  expect(sendPhotos(second, NEXT)).toEqual([newer]);
  await until(() => expect(shownOn(first, id, NEXT)).toBe(newer));
});
