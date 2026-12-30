import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { isPhotoIn, photoCells } from '@/store/photo-places';
import { hasRecipe } from '@/store/recently-deleted';
import {
  type CloudPhotoOfRecipe,
  keepDownloaded,
  photosToRecover,
  photosToSend,
  photosToShow,
  type ReplacedPhoto,
  replacedByRecipe,
} from '@/store/recipe-photos';
import { isPhotoUsed } from '@/store/recipes';

import { setRealTimer } from '@/sync/waits';

import { KEPT_PHOTO_PREFIX, photoIdOf, type PhotoSize } from '../photo-files';

import type { PhotoBytes, PhotoFile } from './client';
import {
  createDownloads,
  type DownloadsOptions,
  type PhotoKeeper,
  type PhotoSource,
} from './downloads';
import { createUploads, type UploadTarget } from './uploads';

/** The photos kept on this device, those of the cloud under their id. */
export type DevicePhotos = PhotoKeeper &
  Readonly<{
    /** The URI that a kept photo has here, for `usePhotoSource` and `photoUri`. */
    uriOf: (photoId: string) => string;
    list: () => Promise<readonly PhotoFile[]>;
    /** Undefined if it isn't here. */
    read: (file: PhotoFile) => Promise<Uint8Array<ArrayBuffer> | undefined>;
    /** Both files. A failure only leaves strays. */
    remove: (photoId: string) => void;
  }>;

/**
 * What the recipe's screen can draw: `full` is all that there is to draw, also nothing. Without
 * anything to draw yet, `loading` or, if it isn't on its way, `later`.
 */
export type PhotoDetail = PhotoSize | 'loading' | 'later';

/** How it goes with the full photos that this device lacks. `stuck`: none can come now. */
export type MissingState = 'ready' | 'coming' | 'stuck';

export type CloudPhotosOptions = Readonly<{
  store: AppStore;
  whenSaved: DeviceStorage['whenSaved'];
  device: DevicePhotos;
  /** Only tests change them. */
  timing?: Pick<DownloadsOptions, 'now' | 'setTimer' | 'random'>;
}>;

/** The most that the server takes for a thumbnail. */
const MAX_THUMBNAIL = 500_000;

/** A photo just picked goes up in less, and there is nothing to say. */
export const LATE_MS = 20_000;

const NO_PHOTOS: readonly ReplacedPhoto[] = [];

/** An id comes from another device, and goes into an address and the name of a file. */
const isPhotoId = (id: string) => photoIdOf(`${KEPT_PHOTO_PREFIX}${id}`) === id;

/**
 * The photos that other devices picked: which one each recipe shows here, and getting those that
 * this device lacks (task S8.4). Thumbnails come by themselves, and each full photo when its recipe
 * is opened. While no recipe has a row in `recipePhotos`, it downloads nothing and doesn't even look.
 * And it sends those that only this device has (task S8.5, `uploads.ts`).
 *
 * What is shown goes away only once what takes its place is here. The files are what says whether a
 * photo is here, not a note of ours, so one that the browser cleared is downloaded again.
 */
export function createCloudPhotos({ store, whenSaved, device, timing }: CloudPhotosOptions) {
  const watchers = new Set<() => void>();
  const opened = new Map<string, number>();
  let spaceId: string | undefined;
  /** Undefined until it is read, and if it can't be. Then nothing is downloaded. */
  let kept: Readonly<Record<PhotoSize, Set<string>>> | undefined;
  let isListing = false;
  let known: ReadonlyMap<string, CloudPhotoOfRecipe> | undefined;
  let replaced: ReadonlyMap<string, readonly ReplacedPhoto[]> | undefined;
  /** The replaced photos that someone looks at, and in how many places. */
  const previewed = new Map<string, number>();
  let isLookPending = false;
  /** Rows or `photoUri` changed in the transaction that is ending. */
  let isDirty = false;
  /** How many asked for all the full photos. */
  let bringing = 0;
  /** How many photos only this device has. */
  let left = 0;
  /** For longer than `LATE_MS` there has always been some. */
  let isLate = false;
  let cancelLate: (() => void) | undefined;

  const recipes = () => (known ??= photosToShow(store, spaceId));
  const allReplaced = () => (replaced ??= replacedByRecipe(store, spaceId));
  const has = (photoId: string, size: PhotoSize) => kept?.[size].has(photoId) === true;
  const hasAny = (photoId: string) => has(photoId, 'thumbnail') || has(photoId, 'full');

  /** The photo of the space that this device should have. Also its own, if its file was lost. */
  function wantedOf({ shown }: CloudPhotoOfRecipe): string | undefined {
    const photoId = shown?.kind === 'local' ? photoIdOf(shown.photoUri) : shown?.photoId;
    return photoId !== undefined && isPhotoId(photoId) && isPhotoIn(store, photoId, spaceId)
      ? photoId
      : undefined;
  }

  /** What the app keeps by itself is noted here: `photoUri` changes once the files are in place. */
  function noteOwn(before: unknown, after: unknown) {
    const [old, own] = [before, after].map((uri) =>
      typeof uri === 'string' ? photoIdOf(uri) : undefined,
    );
    if (kept !== undefined && old !== own) {
      for (const ids of [kept.thumbnail, kept.full]) {
        // If its files stay, this finds them before it downloads anything.
        if (old !== undefined) ids.delete(old);
        if (own !== undefined) ids.add(own);
      }
    }
  }

  function wanted(): PhotoFile[] {
    if (kept === undefined) {
      return [];
    }
    const lacking = [...recipes()]
      .reverse() // The last recipes added first.
      .flatMap(([recipeId, photo]) => {
        const photoId = wantedOf(photo);
        return photoId === undefined ? [] : [{ recipeId, photoId, isOpen: opened.has(recipeId) }];
      })
      .filter(
        ({ photoId, isOpen }) => !(isOpen || bringing > 0 ? has(photoId, 'full') : hasAny(photoId)),
      );
    const urgency = ({ recipeId, isOpen }: (typeof lacking)[number]) =>
      isOpen ? 0 : hasRecipe(store, recipeId) ? 1 : 2;
    const previews = [...previewed.keys()].filter(
      (id) => isPhotoId(id) && isPhotoIn(store, id, spaceId) && !hasAny(id),
    );
    return [
      ...previews.map((photoId): PhotoFile => ({ photoId, size: 'thumbnail' })),
      ...lacking
        .sort((a, b) => urgency(a) - urgency(b))
        .map(({ photoId }): PhotoFile => ({
          photoId,
          // Whoever has the full photo has its thumbnail too, as when a photo is picked.
          size: has(photoId, 'thumbnail') ? 'full' : 'thumbnail',
        })),
    ];
  }

  const downloads = createDownloads({
    ...timing,
    keeper: device,
    wanted,
    onKept({ photoId, size }) {
      kept?.[size].add(photoId);
      refresh();
    },
    onChange: tell,
  });

  async function readBoth(photoUri: string): Promise<PhotoBytes | undefined> {
    const photoId = photoIdOf(photoUri) ?? '';
    const full = await device.read({ photoId, size: 'full' });
    if (full === undefined) {
      return undefined;
    }
    // One that lost its thumbnail is its own, if it is small enough.
    const small = full.length <= MAX_THUMBNAIL ? full : undefined;
    const thumbnail = (await device.read({ photoId, size: 'thumbnail' })) ?? small;
    return thumbnail && { full, thumbnail };
  }

  const uploads = createUploads({
    ...timing,
    store,
    read: readBoth,
    inTurn: (photoId, signal, action) => device.inTurn({ photoId, size: 'full' }, signal, action),
    onChange() {
      countLeft();
      tell();
    },
  });

  function tell() {
    [...watchers].forEach((watcher) => watcher());
  }

  /** The full photos of the space that this device doesn't have, also of recently deleted recipes. */
  function missing(): PhotoFile[] {
    return kept === undefined
      ? []
      : [...recipes().values()].flatMap((photo) => {
          const photoId = wantedOf(photo);
          return photoId === undefined || has(photoId, 'full') ? [] : [{ photoId, size: 'full' }];
        });
  }

  /** A transaction may change hundreds of cells, and each look goes through all the rows. */
  const noteChange = () => {
    known = undefined;
    replaced = undefined;
    isDirty = true;
  };

  /** After a change of the rows, or of the space. */
  function changed() {
    known = undefined;
    replaced = undefined;
    refresh();
  }

  /** Also after a change of the files alone, which says nothing new of 900 recipes. */
  function refresh() {
    tell();
    if (!isLookPending) {
      isLookPending = true;
      // Once for all that changes at the same time, and never inside a change of the store.
      queueMicrotask(() => {
        isLookPending = false;
        look();
      });
    }
  }

  /** It goes through all the recipes, so only once after each change, and not when it is read. */
  function countLeft() {
    const before = left;
    const time = (timing?.now ?? Date.now)();
    left =
      spaceId === undefined
        ? 0
        : photosToSend(store, spaceId, time).filter(({ photoId }) => !uploads.isLost(photoId))
            .length;
    if (left === 0) {
      cancelLate?.();
      cancelLate = undefined;
      isLate = false;
    } else if (!isLate) {
      cancelLate ??= (timing?.setTimer ?? setRealTimer)(() => {
        isLate = true;
        tell();
      }, LATE_MS);
    }
    if (left !== before) {
      tell();
    }
  }

  function look() {
    countLeft();
    uploads.look();
    if (recipes().size === 0) {
      return;
    }
    if (kept === undefined) {
      void list();
      return;
    }
    if (spaceId !== undefined) {
      for (const [recipeId, { shown }] of recipes()) {
        if (shown?.kind === 'remote' && has(shown.photoId, 'full')) {
          const { photoId } = shown;
          keepDownloaded(store, recipeId, { photoId, photoUri: device.uriOf(photoId) }, spaceId);
        }
      }
    }
    downloads.look();
  }

  async function list() {
    if (isListing) {
      return;
    }
    isListing = true;
    try {
      const files = await device.list();
      const idsOf = (size: PhotoSize) =>
        new Set(files.filter((file) => file.size === size).map(({ photoId }) => photoId));
      kept = { thumbnail: idsOf('thumbnail'), full: idsOf('full') };
      refresh();
    } catch {
      // Without it, photos could be downloaded twice. The next change or connection tries again.
    } finally {
      isListing = false;
    }
  }

  /** Whether nothing shows a photo any more, nor ever will: its row was deleted for good. */
  const isOver = (photoId: string) =>
    !store.hasRow('recipePhotos', photoId) &&
    photoCells(store, photoId) !== undefined &&
    !isPhotoUsed(store, device.uriOf(photoId));

  /** Otherwise they would stay for ever, as no `photoUri` names those that were only seen. */
  function removeThoseOver() {
    const photoIds = new Set([...(kept?.thumbnail ?? []), ...(kept?.full ?? [])]);
    for (const photoId of [...photoIds].filter(isOver)) {
      whenSaved(() => {
        if (isOver(photoId)) {
          device.remove(photoId);
          kept?.thumbnail.delete(photoId);
          kept?.full.delete(photoId);
        }
      });
    }
  }

  /** The URIs that a recipe can show, the best first. */
  function candidatesOf({ shown, current }: CloudPhotoOfRecipe, own: string): string[] {
    if (shown === undefined) {
      // Left behind by a space that this device was in, or not there yet in this one.
      return current.filter(isPhotoId).map(device.uriOf);
    }
    if (shown.kind === 'local') {
      return [shown.photoUri];
    }
    // The one of before stays until the other one is here.
    return [...(isPhotoId(shown.photoId) ? [device.uriOf(shown.photoId)] : []), own];
  }

  /** The URI of the photo to draw for a recipe, or '' for none. `own` is its `photoUri`. */
  function uriOf(recipeId: string, own: string): string {
    const photo = recipes().get(recipeId);
    if (photo === undefined) {
      return own;
    }
    const isHere = (uri: string) => {
      const photoId = photoIdOf(uri);
      return photoId === undefined || kept === undefined || hasAny(photoId);
    };
    return candidatesOf(photo, own).find(isHere) ?? '';
  }

  /** What there is to draw of a recipe in its screen. `own` as in `uriOf`. */
  function detailOf(recipeId: string, own: string): PhotoDetail {
    const photo = recipes().get(recipeId);
    if (photo === undefined || kept === undefined) {
      return 'full';
    }
    const uri = uriOf(recipeId, own);
    const photoId = photoIdOf(uri);
    if (photoId !== undefined && has(photoId, 'thumbnail') && !has(photoId, 'full')) {
      return 'thumbnail';
    }
    const missing = uri === '' ? wantedOf(photo) : undefined;
    if (missing === undefined) {
      return 'full';
    }
    return downloads.isComing({ photoId: missing, size: 'thumbnail' }) ? 'loading' : 'later';
  }

  return {
    watch(watcher: () => void): () => void {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    uriOf,
    detailOf,
    /** Follows the recipes, until the function that it returns is called. */
    start(): () => void {
      const listeners = [
        store.addTableListener('recipePhotos', noteChange),
        store.addTableListener('photoPlaces', noteChange),
        store.addTableListener('photosWaiting', noteChange),
        store.addRowIdsListener('recipes', noteChange),
        store.addCellListener(
          'recipes',
          null,
          'photoUri',
          (_store, _table, _id, _cell, after, before) => {
            noteOwn(before, after);
            noteChange();
          },
        ),
        store.addCellListener('recipes', null, 'photoPickedAt', noteChange),
        store.addDidFinishTransactionListener(() => {
          if (isDirty) {
            isDirty = false;
            changed();
          }
        }),
      ];
      changed();
      return () => listeners.forEach((listener) => store.delListener(listener));
    },
    /** The space that this device is in, connected or not. Its downloads stop when it leaves. */
    enter(space?: string): () => void {
      spaceId = space;
      changed();
      return () => {
        spaceId = undefined;
        downloads.changeSpace();
        uploads.leave();
        changed();
      };
    },
    /** While connected to that space. Returns how to stop. */
    connect(source: PhotoSource): () => void {
      const disconnect = downloads.connect(source);
      refresh();
      if (recipes().size > 0 || store.getRowIds('photoPlaces').length > 0) {
        void list().then(removeThoseOver);
      }
      return disconnect;
    },
    /** How many full photos of the space aren't on this device. */
    countMissing: () => missing().length,
    missingState(): MissingState {
      const isComing = bringing > 0 && missing().some((file) => downloads.isComing(file));
      if (isComing) {
        return 'coming';
      }
      return bringing === 0 && downloads.canStart() ? 'ready' : 'stuck';
    },
    /** Brings them all, until the function that it returns is called. */
    bringMissing(): () => void {
      bringing++;
      missing().forEach(({ photoId }) => {
        downloads.askAgain({ photoId, size: 'thumbnail' });
        downloads.askAgain({ photoId, size: 'full' });
      });
      refresh();
      return () => {
        bringing--;
        refresh();
      };
    },
    /** While up to date with that space: the photos of this device go up. Returns how to stop. */
    upload: (target: UploadTarget): (() => void) => uploads.connect(target),
    /** Whether photos of this device stay only here because no more fit in the cloud. */
    isFull: uploads.isFull,
    /** The photos that a recipe had, the last one first. The same list until something changes. */
    replacedOf: (recipeId: string): readonly ReplacedPhoto[] =>
      allReplaced().get(recipeId) ?? NO_PHOTOS,
    /** Whether there is any to recover, in the recipes that aren't deleted. */
    hasReplaced(): boolean {
      const time = (timing?.now ?? Date.now)();
      return [...allReplaced()].some(
        ([recipeId, all]) => hasRecipe(store, recipeId) && photosToRecover(all, time).length > 0,
      );
    },
    /** The URI of a replaced photo, or '' if nothing of it is on this device. */
    previewOf: (photoId: string): string => (hasAny(photoId) ? device.uriOf(photoId) : ''),
    isPreviewComing: (photoId: string): boolean =>
      downloads.isComing({ photoId, size: 'thumbnail' }),
    /** Someone looks at a replaced photo, so its thumbnail is wanted. Returns how to stop. */
    preview(photoId: string): () => void {
      previewed.set(photoId, (previewed.get(photoId) ?? 0) + 1);
      downloads.askAgain({ photoId, size: 'thumbnail' });
      refresh();
      return () => {
        const left = (previewed.get(photoId) ?? 1) - 1;
        if (left > 0) {
          previewed.set(photoId, left);
        } else {
          previewed.delete(photoId);
        }
      };
    },
    /** How many are only on this device; 0 while they are just going up. */
    photosLeft: (): number => (isLate || uploads.isFull() ? left : 0),
    /** Someone looks at a recipe, so its full photo is wanted. Returns how to say that it closed. */
    open(recipeId: string): () => void {
      opened.set(recipeId, (opened.get(recipeId) ?? 0) + 1);
      const photo = recipes().get(recipeId);
      const photoId = photo && wantedOf(photo);
      if (photoId !== undefined) {
        downloads.askAgain({ photoId, size: 'thumbnail' });
        downloads.askAgain({ photoId, size: 'full' });
      }
      refresh();
      return () => {
        const left = (opened.get(recipeId) ?? 1) - 1;
        if (left > 0) {
          opened.set(recipeId, left);
        } else {
          opened.delete(recipeId);
        }
      };
    },
  };
}

export type CloudPhotos = ReturnType<typeof createCloudPhotos>;
