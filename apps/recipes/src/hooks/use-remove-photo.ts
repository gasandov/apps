import { useCallback } from 'react';

import { removePhotoOnceSaved } from '@/lib/photo-cleanup';
import { removePhoto } from '@/lib/photo-storage';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';

/** Deletes a photo a recipe no longer uses. Call it after changing the store. */
export function useRemovePhoto(): (uri: string) => void {
  const store = useAppStore();
  const { whenSaved } = useDeviceStorage();
  return useCallback(
    (uri) => removePhotoOnceSaved(uri, store, whenSaved, removePhoto),
    [store, whenSaved],
  );
}
