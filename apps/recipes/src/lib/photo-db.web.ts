import { createDatabase } from './indexed-db.web';
import { withTimeLimit } from './time-limit';

/**
 * A small IndexedDB store for web photos. Photos have a database of their own,
 * not the recipes' (`persister.web.ts`): that one rewrites everything on every
 * change, and this one is only touched for the photo itself. Two databases also
 * mean that an upgrade or a problem in one never blocks the other.
 */
const database = createDatabase('recipes-photos', 'photos');

/** Longest wait for the browser, so a stuck database can't leave a form saving forever. */
const TIME_LIMIT_MS = 15_000;

function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return withTimeLimit(TIME_LIMIT_MS, (signal) =>
    database.run(
      mode,
      (store) => {
        const request = action(store);
        return () => request.result;
      },
      signal,
    ),
  );
}

export async function putPhoto(key: string, photo: Blob): Promise<void> {
  await run('readwrite', (store) => store.put(photo, key));
}

/** The saved photo, or undefined if there is none under this key. */
export async function getPhoto(key: string): Promise<Blob | undefined> {
  const value: unknown = await run('readonly', (store) => store.get(key));
  return value instanceof Blob ? value : undefined;
}

export const hasPhoto = async (key: string): Promise<boolean> =>
  (await run('readonly', (store) => store.count(key))) > 0;

export async function listPhotoKeys(): Promise<string[]> {
  const keys = await run('readonly', (store) => store.getAllKeys());
  return keys.filter((key) => typeof key === 'string');
}

export async function deletePhoto(key: string): Promise<void> {
  await run('readwrite', (store) => store.delete(key));
}
