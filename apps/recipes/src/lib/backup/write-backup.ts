import { countNested } from '@apps/shared';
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
import { BACKUP_LIMITS, type BackupLimits } from './limits';
import { createZipWriter, type WriteBytes } from './zip-writer';

export type WrittenBackup = Readonly<{
  /** Those that can be restored, without the next ones. */
  recipes: number;
  /** Those of «Eliminadas recientemente» that can be restored. */
  recentlyDeleted: number;
  photos: number;
  /** What isn't in the backup, or could not be restored from it. */
  problems: readonly BackupProblem[];
}>;

export type WriteBackupOptions = Readonly<{
  store: AppStore;
  /** The space that this device is in, if any. */
  spaceId?: string;
  /** `readPhoto` of `photo-storage`. */
  readPhoto: (uri: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Gets the file piece by piece, in order. */
  write: WriteBytes;
  now?: () => number;
  /** Only tests change them. */
  limits?: BackupLimits;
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
  spaceId,
  readPhoto,
  write,
  now = Date.now,
  limits = BACKUP_LIMITS,
}: WriteBackupOptions): Promise<WrittenBackup> {
  const time = now();
  const { data, photos, cloudOnly, leftBehind } = collectBackup(store, time, spaceId);
  const text = backupToJson(data);
  const json = strToU8(text);
  if (
    json.length > limits.textBytes ||
    countNested(text) > limits.textLists ||
    countRows(data) > limits.rows
  ) {
    throw new Error('There are more recipes than a backup can hold');
  }
  const damaged = new Set(data.recipes.filter((recipe) => !canRestoreRecipe(recipe)));
  const problems: BackupProblem[] = [...damaged].map(({ title }) => ({
    kind: 'recipe',
    name: title,
  }));
  problems.push(
    ...cloudOnly.map((name) => ({ kind: 'cloudPhoto', name }) as const),
    ...leftBehind.map((name) => ({ kind: 'leftPhoto', name }) as const),
  );
  const restorable = data.recipes.filter((recipe) => !damaged.has(recipe));
  const recentlyDeleted = restorable.filter(({ deletedAt }) => deletedAt !== undefined).length;

  const zip = createZipWriter(write, new Date(time));
  await zip.add(RECIPES_PATH, new Uint8Array(json), true);
  let size = json.length + ENTRY_OVERHEAD;
  let packed = 0;
  for (const { path, photoUri, title } of photos) {
    const photo = await readPhoto(photoUri).catch(() => undefined);
    const newSize = size + (photo?.length ?? 0) + ENTRY_OVERHEAD;
    const fits = newSize <= limits.totalBytes && packed + 1 < limits.entries;
    if (photo === undefined || !fits || !isBackupPhoto(photo)) {
      problems.push({ kind: 'photo', name: title });
      continue;
    }
    await zip.add(path, photo, false);
    size = newSize;
    packed++;
  }
  await zip.finish();
  return {
    recipes: restorable.length - recentlyDeleted,
    recentlyDeleted,
    photos: packed,
    problems,
  };
}
