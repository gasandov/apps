import type { AppStore } from './create-store';
import { type CheckedRows, checkDeletions } from './deletion-rule';
import { type Content, mergeChanges } from './mergeable-content';
import { isPhotoUsed } from './recipes';

/**
 * Runs a merge into the store, which returns the merged content if it is at
 * hand, and then makes deletions win over edits (see `deletion-rule.ts`).
 * Rejects only if the merge does.
 */
export type MergeKeepingDeletions = <Merged extends Content | void>(
  merge: () => Promise<Merged>,
) => Promise<Merged>;

export type DeletionKeeper = Readonly<{
  merge: MergeKeepingDeletions;
  /**
   * The photos of recipes deleted elsewhere that no recipe uses, each one once.
   * Only ask when everything merged so far is saved: until then, the saved
   * recipe may still need its photo.
   */
  takeUnusedPhotos: () => string[];
}>;

/** A recipe's photo, before anyone knows whether the recipe is deleted. */
type PhotoLink = readonly [recipeId: string, photoUri: unknown];

function photosInStore(store: AppStore): PhotoLink[] {
  return store.getRowIds('recipes').map((id) => [id, store.getCell('recipes', id, 'photoUri')]);
}

function photosInContent([[tables]]: Content): PhotoLink[] {
  return Object.entries(tables.recipes?.[0] ?? {}).map(([id, [cells]]) => [
    id,
    cells.photoUri?.[0],
  ]);
}

/** Every merge into the saved store goes through one of these. */
export function createDeletionKeeper(store: AppStore): DeletionKeeper {
  let checked: CheckedRows | undefined;
  const photosToRemove = new Set<string>();

  async function finishDeletions(links: readonly PhotoLink[]): Promise<void> {
    const check = checkDeletions(store, checked);
    await mergeChanges(store, check.changes);
    checked = check.checked;
    const lost = Object.entries(check.lostRecipes).map(([id, cells]): PhotoLink => [
      id,
      cells.photoUri?.[0],
    ]);
    for (const [id, photoUri] of [...links, ...lost]) {
      if (typeof photoUri === 'string' && photoUri !== '' && checked.deletedRecipes.has(id)) {
        photosToRemove.add(photoUri);
      }
    }
  }

  return {
    async merge(merge) {
      // The deletion may be newer than the photo. Then the merge takes away the
      // only link to it, so the links are read from both sides first.
      const here = photosInStore(store);
      const content = await merge();
      try {
        await finishDeletions([...here, ...(content ? photosInContent(content) : [])]);
      } catch (error) {
        // The recipes are more important: the app opens and saves without the rule,
        // which is tried again with the next merge.
        console.error('Deletions could not be finished', error);
      }
      return content;
    },
    takeUnusedPhotos() {
      const photos = [...photosToRemove].filter((photoUri) => !isPhotoUsed(store, photoUri));
      photosToRemove.clear();
      return photos;
    },
  };
}
