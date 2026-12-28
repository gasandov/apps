import { strFromU8 } from 'fflate';

import {
  type BackupData,
  type BackupProblem,
  type BackupRecipe,
  parseBackupJson,
  RECIPES_PATH,
} from './backup-json';
import { isBackupPhoto } from './jpeg';
import { BACKUP_LIMITS } from './limits';
import {
  type ByteSource,
  openZip,
  readEntry,
  type Zip,
  type ZipEntry,
  ZipError,
} from './zip-reader';

/** A backup that was checked whole. Reading it changed nothing on the device. */
export type OpenBackup = Readonly<{
  /** A recipe has a `photo` only if it is in the file and looks right. */
  data: BackupData;
  /** What the file has and can't be used. */
  problems: readonly BackupProblem[];
  /** The file was cut or damaged, so there may be photos missing. */
  isCut: boolean;
  /** Reads a photo again, as they aren't kept in memory. Undefined if the file is no longer there. */
  loadPhoto: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>;

/**
 * - `notBackup`: another kind of file.
 * - `damaged`: the recipes in it can't be read.
 * - `newerVersion`: made by a newer version of the app, so this one has to be updated.
 * - `tooBig`: far larger than any backup.
 */
export type BackupFileProblem = 'notBackup' | 'damaged' | 'newerVersion' | 'tooBig';

export type BackupReading =
  Readonly<{ ok: true; backup: OpenBackup }> | Readonly<{ ok: false; problem: BackupFileProblem }>;

/**
 * Where the recipes are. Some computers unpack a ZIP by themselves, and packing it
 * again may put everything inside a folder.
 */
function findRecipes({ entries }: Zip): ZipEntry | undefined {
  return [...entries.values()]
    .filter(({ path }) => path === RECIPES_PATH || path.endsWith(`/${RECIPES_PATH}`))
    .sort((a, b) => a.path.length - b.path.length)[0];
}

async function readChecked(source: ByteSource): Promise<BackupReading> {
  const zip = await openZip(source);
  const recipesEntry = findRecipes(zip);
  if (recipesEntry === undefined) {
    return { ok: false, problem: zip.isCut ? 'damaged' : 'notBackup' };
  }
  const text = strFromU8(await readEntry(source, recipesEntry, BACKUP_LIMITS.textBytes));
  const parsed = parseBackupJson(text);
  if (!parsed.ok) {
    return parsed;
  }

  const folder = recipesEntry.path.slice(0, -RECIPES_PATH.length);
  async function loadPhoto(path: string) {
    // Only looks up names in the ZIP: a path never reaches the device's own files.
    const entry = zip.entries.get(`${folder}${path}`);
    try {
      const photo = entry && (await readEntry(source, entry, BACKUP_LIMITS.photoBytes));
      return photo !== undefined && isBackupPhoto(photo) ? photo : undefined;
    } catch {
      return undefined; // One photo less, but the recipe is fine.
    }
  }

  const problems = [...parsed.problems];
  const recipes: BackupRecipe[] = [];
  let unpacked = recipesEntry.size;
  for (const recipe of parsed.data.recipes) {
    const { photo: path, ...withoutPhoto } = recipe;
    const photo = path === undefined ? undefined : await loadPhoto(path);
    unpacked += photo?.length ?? 0;
    if (unpacked > BACKUP_LIMITS.totalBytes) {
      return { ok: false, problem: 'tooBig' };
    }
    if (path !== undefined && photo === undefined) {
      problems.push({ kind: 'photo', name: recipe.title });
    }
    recipes.push(photo === undefined ? withoutPhoto : recipe);
  }
  const data = { ...parsed.data, recipes };
  return { ok: true, backup: { data, problems, isCut: zip.isCut, loadPhoto } };
}

const FILE_PROBLEMS = { notZip: 'notBackup', damaged: 'damaged', tooBig: 'tooBig' } as const;

/**
 * Checks a whole file and says what can be restored from it. Writes nothing. Never
 * rejects: whatever can't be read counts as damaged.
 */
export async function readBackup(source: ByteSource): Promise<BackupReading> {
  try {
    return await readChecked(source);
  } catch (error) {
    return {
      ok: false,
      problem: error instanceof ZipError ? FILE_PROBLEMS[error.problem] : 'damaged',
    };
  }
}
