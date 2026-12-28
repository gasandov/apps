import { countNested } from '@apps/shared';
import { strFromU8 } from 'fflate';

import {
  type BackupData,
  type BackupProblem,
  type BackupRecipe,
  parseBackupJson,
  RECIPES_PATH,
} from './backup-json';
import { isBackupPhoto } from './jpeg';
import { BACKUP_LIMITS, type BackupLimits } from './limits';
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

/** How much of a file is read to see if it is text of a backup (bytes). */
const START_BYTES = 1024;

/** Without what editors may add before the text: blank lines, or the mark of the encoding (BOM). */
const textOf = (bytes: Uint8Array) => strFromU8(bytes).trimStart();

/**
 * A `recetas.json` by itself: Safari on a Mac may unpack what it downloads, and then
 * that is the file people find. It has every recipe, and its photos count as missing.
 */
async function readBareText(source: ByteSource, limits: BackupLimits): Promise<BackupReading> {
  // Only a backup starts like this, so another file, maybe a huge one, isn't read whole.
  const start = textOf(await source.read(0, Math.min(START_BYTES, source.size)));
  if (!start.startsWith('{') || source.size > limits.textBytes) {
    return { ok: false, problem: 'notBackup' };
  }
  const text = textOf(await source.read(0, source.size));
  return checkBackup(text, source.size, async () => undefined, limits);
}

async function readChecked(source: ByteSource, limits: BackupLimits): Promise<BackupReading> {
  const zip = await openZip(source).catch((error: unknown) => {
    if (error instanceof ZipError && error.problem === 'notZip') {
      return undefined;
    }
    throw error;
  });
  if (zip === undefined) {
    return readBareText(source, limits);
  }
  const { entries, isCut } = zip;
  const recipesEntry = findRecipes(zip);
  if (recipesEntry === undefined) {
    return { ok: false, problem: isCut ? 'damaged' : 'notBackup' };
  }
  const text = textOf(await readEntry(source, recipesEntry, limits.textBytes));
  const folder = recipesEntry.path.slice(0, -RECIPES_PATH.length);
  async function loadPhoto(path: string) {
    // Only looks up names in the ZIP: a path never reaches the device's own files.
    const entry = entries.get(`${folder}${path}`);
    try {
      const photo = entry && (await readEntry(source, entry, BACKUP_LIMITS.photoBytes));
      return photo !== undefined && isBackupPhoto(photo) ? photo : undefined;
    } catch {
      return undefined; // One photo less, but the recipe is fine.
    }
  }

  return checkBackup(text, recipesEntry.size, loadPhoto, limits, isCut);
}

/** Checks the text of a backup, which took `textBytes`, and each of its photos. */
async function checkBackup(
  text: string,
  textBytes: number,
  loadPhoto: OpenBackup['loadPhoto'],
  limits: BackupLimits,
  isCut = false,
): Promise<BackupReading> {
  if (countNested(text) > limits.textLists) {
    return { ok: false, problem: 'tooBig' };
  }
  const parsed = parseBackupJson(text);
  if (!parsed.ok) {
    return parsed;
  }
  const problems = [...parsed.problems];
  const recipes: BackupRecipe[] = [];
  let unpacked = textBytes;
  for (const recipe of parsed.data.recipes) {
    const { photo: path, ...withoutPhoto } = recipe;
    const photo = path === undefined ? undefined : await loadPhoto(path);
    unpacked += photo?.length ?? 0;
    if (unpacked > limits.totalBytes) {
      return { ok: false, problem: 'tooBig' };
    }
    if (path !== undefined && photo === undefined) {
      problems.push({ kind: 'photo', name: recipe.title });
    }
    recipes.push(photo === undefined ? withoutPhoto : recipe);
  }
  const data = { ...parsed.data, recipes };
  return { ok: true, backup: { data, problems, isCut, loadPhoto } };
}

const FILE_PROBLEMS = { notZip: 'notBackup', damaged: 'damaged', tooBig: 'tooBig' } as const;

/**
 * Checks a whole file and says what can be restored from it. Writes nothing. Never
 * rejects: whatever can't be read counts as damaged. Only tests change the limits.
 */
export async function readBackup(
  source: ByteSource,
  limits: BackupLimits = BACKUP_LIMITS,
): Promise<BackupReading> {
  try {
    return await readChecked(source, limits);
  } catch (error) {
    return {
      ok: false,
      problem: error instanceof ZipError ? FILE_PROBLEMS[error.problem] : 'damaged',
    };
  }
}
