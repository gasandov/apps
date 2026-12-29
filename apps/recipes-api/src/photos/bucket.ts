// Minimal shapes of the R2 types we use (the project has no workers-types package).
export interface StoredFile {
  readonly body: ReadableStream<Uint8Array>;
  readonly size: number;
}

export interface Bucket {
  /** What a file is, without it. Null if there is none. */
  head(key: string): Promise<object | null>;
  get(key: string): Promise<StoredFile | null>;
  /** A stream must have a known length. All of it is stored, or nothing. */
  put(key: string, value: Uint8Array | ReadableStream<Uint8Array>): Promise<unknown>;
  /** At most 1,000 keys. Those that don't exist are fine. */
  delete(keys: string[]): Promise<void>;
}

export interface PhotoFiles {
  readonly photo: string;
  readonly thumbnail: string;
}

/** Where a photo is in R2. Both parts are UUIDs, so no photo can end up in another space. */
export function filesOf(spaceId: string, photoId: string): PhotoFiles {
  const photo = `${spaceId}/${photoId}`;
  return { photo, thumbnail: `${photo}.thumb` };
}

/** Photos to delete at once. Few, so that each step ends in time and none has to be repeated. */
export const DELETED_AT_ONCE = 100;
