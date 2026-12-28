import { strToU8 } from 'fflate';

import type { AppStore } from '@/store/create-store';

import {
  type BackupProblem,
  backupToJson,
  canRestoreRecipe,
  countRows,
  RECIPES_PATH,
} from './backup-json';
import { collectBackup } from './collect-backup';
import { isBackupPhoto } from './jpeg';
import { BACKUP_LIMITS } from './limits';
import { createZipWriter, type WriteBytes } from './zip-writer';

export type WrittenBackup = Readonly<{
  recipes: number;
  photos: number;
  /** What isn't in the backup, or could not be restored from it. */
  problems: readonly BackupProblem[];
}>;

export type WriteBackupOptions = Readonly<{
  store: AppStore;
  /** `readPhoto` of `photo-storage`. */
  readPhoto: (uri: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Gets the file piece by piece, in order. */
  write: WriteBytes;
  now?: () => number;
}>;

/** Room for the ZIP's own data about each file. */
const ENTRY_OVERHEAD = 1000;

/**
 * Writes a backup of this device. The recipes go first, so that a file that was cut
 * still has them. A photo that can't be read is left out and reported.
 *
 * Rejects if `write` does, or if there are more recipes than a backup can hold.
 */
export async function writeBackup({
  store,
  readPhoto,
  write,
  now = Date.now,
}: WriteBackupOptions): Promise<WrittenBackup> {
  const time = now();
  const { data, photos } = collectBackup(store, time);
  const json = strToU8(backupToJson(data));
  if (json.length > BACKUP_LIMITS.textBytes || countRows(data) > BACKUP_LIMITS.rows) {
    throw new Error('There are more recipes than a backup can hold');
  }
  const problems: BackupProblem[] = data.recipes
    .filter((recipe) => !canRestoreRecipe(recipe))
    .map(({ title }) => ({ kind: 'recipe', name: title }));

  const zip = createZipWriter(write, new Date(time));
  await zip.add(RECIPES_PATH, new Uint8Array(json), true);
  let size = json.length + ENTRY_OVERHEAD;
  let packed = 0;
  for (const { path, photoUri, title } of photos) {
    const photo = await readPhoto(photoUri).catch(() => undefined);
    const newSize = size + (photo?.length ?? 0) + ENTRY_OVERHEAD;
    const fits = newSize <= BACKUP_LIMITS.totalBytes && packed + 1 < BACKUP_LIMITS.entries;
    if (photo === undefined || !fits || !isBackupPhoto(photo)) {
      problems.push({ kind: 'photo', name: title });
      continue;
    }
    await zip.add(path, photo, false);
    size = newSize;
    packed++;
  }
  await zip.finish();
  return { recipes: data.recipes.length, photos: packed, problems };
}
