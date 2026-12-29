import { FakeIndexedDb, installGlobals } from '@/test-utils/fake-indexed-db';

import type { PhotoFile } from '../client';
import { devicePhotos } from '../device-photos.web';

jest.mock('@/lib/uuid', () => ({}));

const ID = '3f2b8a10-1111-4111-8111-111111111111';
const THUMBNAIL: PhotoFile = { photoId: ID, size: 'thumbnail' };
const FULL: PhotoFile = { photoId: ID, size: 'full' };
const BYTES = new Uint8Array([1, 2, 3]);
const { signal } = new AbortController();

/** One queue for each name, as the browser has for all tabs. */
function createLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request(name: string, _options: unknown, action: () => Promise<unknown>) {
      const turn = (queues.get(name) ?? Promise.resolve()).then(action);
      const ended = turn.catch(() => undefined);
      queues.set(name, ended);
      return turn;
    },
  };
}

const fake = new FakeIndexedDb();
let restoreGlobals: () => void;
const setNavigator = (navigator: object) => {
  restoreGlobals = installGlobals({ indexedDB: fake, localStorage: { length: 0 }, navigator });
};
afterEach(() => restoreGlobals());

it('keeps each file under the key that the rest of the app uses, and lists them', async () => {
  setNavigator({});
  expect(await devicePhotos.list()).toEqual([]);
  await devicePhotos.keep(THUMBNAIL, BYTES);
  expect(await devicePhotos.isKept(THUMBNAIL)).toBe(true);
  expect(await devicePhotos.isKept(FULL)).toBe(false);
  await devicePhotos.keep(FULL, BYTES);
  expect(await devicePhotos.list()).toEqual([THUMBNAIL, FULL]);
  expect(devicePhotos.uriOf(ID)).toBe(`photo:${ID}`);
});

it('says so if it could not be saved, and keeps nothing of it', async () => {
  setNavigator({});
  const other = { ...FULL, photoId: ID.replace('3f', '4f') };
  fake.diskFull = true;
  await expect(devicePhotos.keep(other, BYTES)).rejects.toBeDefined();
  fake.diskFull = false;
  expect(await devicePhotos.isKept(other)).toBe(false);
});

it('lets one tab at a time get a photo, and several photos at once', async () => {
  setNavigator({ locks: createLocks() });
  const steps: string[] = [];
  const get = (file: PhotoFile, tab: string) =>
    devicePhotos.inTurn(file, signal, async () => {
      steps.push(`${tab} starts`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      steps.push(`${tab} ends`);
      return tab;
    });
  const answers = await Promise.all([get(FULL, 'a'), get(FULL, 'b'), get(THUMBNAIL, 'c')]);
  expect(answers).toEqual(['a', 'b', 'c']);
  expect(steps.indexOf('b starts')).toBeGreaterThan(steps.indexOf('a ends'));
  expect(steps.indexOf('c starts')).toBeLessThan(steps.indexOf('a ends'));
});

it('works without the locks of the browser', async () => {
  setNavigator({});
  expect(await devicePhotos.inTurn(FULL, signal, async () => 'done')).toBe('done');
});
