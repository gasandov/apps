import { useEffect, useState } from 'react';

import { getPhoto } from '@/lib/photo-db.web';
import { keptPhotoKey, type PhotoSize, thumbnailKey } from '@/lib/photo-files';

/**
 * The copy asked for, or the other one if it isn't there: old photos have no thumbnail, and one of
 * the cloud may have only that yet.
 */
async function readPhoto(key: string, size: PhotoSize): Promise<Blob | undefined> {
  const [first, second] =
    size === 'thumbnail' ? [thumbnailKey(key), key] : [key, thumbnailKey(key)];
  return (await getPhoto(first).catch(() => undefined)) ?? getPhoto(second);
}

/**
 * The URI an <Image> can show for a recipe photo. A saved web photo lives in
 * the browser's photo database, so it is read into a temporary blob URL,
 * freed when the photo changes or the screen closes. A photo just picked is
 * already a blob URL. Returns '' while the photo loads, and undefined if it
 * is missing or can't be read.
 * With 'thumbnail', the photo's small copy is used when it has one.
 */
export function usePhotoSource(uri: string, size: PhotoSize = 'full'): string | undefined {
  const key = keptPhotoKey(uri);
  const wanted = key === undefined ? undefined : `${size}:${key}`;
  const [loaded, setLoaded] = useState<Readonly<{ wanted: string; url?: string }>>();

  useEffect(() => {
    if (key === undefined || wanted === undefined) {
      return undefined;
    }
    let url: string | undefined;
    let cancelled = false;
    readPhoto(key, size)
      .then((photo) => {
        if (cancelled) {
          return;
        }
        url = photo === undefined ? undefined : URL.createObjectURL(photo);
        setLoaded({ wanted, url });
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({ wanted, url: undefined });
        }
      });
    return () => {
      cancelled = true;
      if (url !== undefined) {
        URL.revokeObjectURL(url);
      }
    };
  }, [key, size, wanted]);

  if (wanted === undefined) {
    return uri;
  }
  return loaded?.wanted === wanted ? loaded.url : '';
}
