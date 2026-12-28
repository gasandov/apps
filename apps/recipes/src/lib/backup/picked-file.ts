import type { ByteSource } from './zip-reader';

/** A file that the person picked. */
export type PickedFile = ByteSource &
  Readonly<{
    name: string;
    /** Frees the file. Call it when nothing more will be read: from then on, `read` rejects. */
    close: () => void;
  }>;

/**
 * Reads one part at a time, and frees the file only after the last read that was
 * asked for. On phones there is one position for all reads, and using a file after
 * it was freed closes the app.
 */
export function createPickedFile(name: string, source: ByteSource, free: () => void): PickedFile {
  let isClosed = false;
  let lastRead: Promise<unknown> = Promise.resolve();
  return {
    name,
    size: source.size,
    read(start, length) {
      if (isClosed) {
        return Promise.reject(new Error('The file is already closed'));
      }
      const bytes = lastRead.then(() => source.read(start, length));
      lastRead = bytes.catch(() => undefined);
      return bytes;
    },
    close() {
      if (!isClosed) {
        isClosed = true;
        // If it fails, only a copy stays in the cache.
        lastRead.then(free).catch(() => undefined);
      }
    },
  };
}
