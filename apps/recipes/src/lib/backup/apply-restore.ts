import { removePhotoOnceSaved } from '@/lib/photo-cleanup';
import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { mergeChanges } from '@/store/mergeable-content';
import { isPhotoUsed } from '@/store/recipes';

import type { BackupProblem } from './backup-json';
import type { OpenBackup } from './read-backup';
import { changesToRestore } from './restore-changes';
import { type PlannedRecipe, planRestore, type RestorePlan } from './restore-plan';

export type RestoreOptions = Readonly<{
  store: AppStore;
  storage: Pick<DeviceStorage, 'merge' | 'save' | 'whenSaved'>;
  backup: OpenBackup;
  /** Those of `photo-storage`. */
  restorePhoto: (bytes: Uint8Array<ArrayBuffer>) => Promise<string | undefined>;
  removePhoto: (uri: string) => void;
  now?: () => number;
}>;

export type RestoreResult =
  /** Done and saved. The plan is what was really done, as something may have changed since the summary. */
  | Readonly<{ status: 'done'; plan: RestorePlan; problems: readonly BackupProblem[] }>
  /**
   * The recipes are in the app but could not be saved: the ones saved before are as they
   * were, and the app tries again with the next change.
   */
  | Readonly<{ status: 'notSaved'; plan: RestorePlan; problems: readonly BackupProblem[] }>
  /** Nothing changed. Most likely, there is no space left. */
  | Readonly<{ status: 'failed'; error?: unknown }>;

/**
 * Restores a backup that the person has confirmed.
 *
 * The photos are saved first and the recipes last, all of them at once. If the app
 * closes before that, only some photos that no recipe uses are left behind, and the
 * backup can be restored again.
 */
export async function applyRestore({
  store,
  storage,
  backup: { data, loadPhoto },
  restorePhoto,
  removePhoto,
  now = Date.now,
}: RestoreOptions): Promise<RestoreResult> {
  // If saving doesn't work already, don't even start.
  if (!(await storage.save())) {
    return { status: 'failed' };
  }

  const problems: BackupProblem[] = [];
  const photoUris = new Map<string, string>();
  const newPhotos = new Set<string>();

  async function keepPhoto({ id, recipe }: PlannedRecipe) {
    const { photo: path, photoUrl, title } = recipe;
    if (path === undefined) {
      if (photoUrl !== undefined) {
        photoUris.set(id, photoUrl);
      }
      return;
    }
    const bytes = await loadPhoto(path);
    const uri = bytes && (await restorePhoto(bytes));
    if (uri === undefined) {
      problems.push({ kind: 'photo', name: title });
    } else {
      newPhotos.add(uri);
      photoUris.set(id, uri);
    }
  }

  let plan = planRestore(store, data);
  const replaced = new Set<string>();
  try {
    for (const planned of plan.recipes.filter(({ takesPhoto }) => takesPhoto)) {
      await keepPhoto(planned);
    }
    await storage.merge(async () => {
      // Again, as saving the photos takes a while. What changed meanwhile must not be lost.
      plan = planRestore(store, data);
      const uris = new Map(
        plan.recipes.flatMap(({ id, takesPhoto }) => {
          const uri = takesPhoto ? photoUris.get(id) : undefined;
          return uri === undefined ? [] : [[id, uri] as const];
        }),
      );
      for (const id of uris.keys()) {
        replaced.add(store.getCell('recipes', id, 'photoUri') ?? '');
      }
      await mergeChanges(store, changesToRestore(store, plan, data, uris, now()));
    });
  } catch (error) {
    [...newPhotos].filter((uri) => !isPhotoUsed(store, uri)).forEach(removePhoto);
    return { status: 'failed', error };
  }

  replaced.delete('');
  for (const uri of [...replaced, ...newPhotos]) {
    // Does nothing to those in use, which should be all the new ones.
    removePhotoOnceSaved(uri, store, storage.whenSaved, removePhoto);
  }
  return { status: (await storage.save()) ? 'done' : 'notSaved', plan, problems };
}
