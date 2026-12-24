/**
 * Deletes a photo the recipes no longer use, but only once that change is
 * saved. Until then the saved recipe still points at the photo, and would lose
 * it on the next launch. If the save fails, the photo is kept.
 */
export async function removePhotoOnceSaved(
  uri: string,
  save: () => Promise<boolean>,
  removePhoto: (uri: string) => void,
): Promise<void> {
  if (await save()) {
    removePhoto(uri);
  }
}
