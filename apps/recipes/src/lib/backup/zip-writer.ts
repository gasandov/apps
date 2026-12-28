import { Deflate, strToU8 } from 'fflate';

import { createBreather } from './breather';
import { crc32 } from './crc32';
import {
  DEFLATED,
  DIRECTORY_END,
  DIRECTORY_ENTRY,
  LOCAL_HEADER,
  STORED,
  UTF8_NAME,
} from './zip-format';

/** Takes the next piece of a file. */
export type WriteBytes = (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;

export type ZipWriter = Readonly<{
  /** Adds a file. `deflate` makes it smaller, which is no use for a photo. */
  add: (path: string, content: Uint8Array<ArrayBuffer>, deflate: boolean) => Promise<void>;
  /** Writes the list of files, without which it isn't a whole ZIP. */
  finish: () => Promise<void>;
}>;

/** How much is compressed between pauses. */
const PIECE_SIZE = 64 * 1024;

/** The version of ZIP needed to read the file, 2.0. */
const ZIP_VERSION = 20;

async function deflated(content: Uint8Array): Promise<Uint8Array<ArrayBuffer>[]> {
  const breathe = createBreather();
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  const deflate = new Deflate((piece) => pieces.push(new Uint8Array(piece)));
  for (let at = 0; at === 0 || at < content.length; at += PIECE_SIZE) {
    deflate.push(content.subarray(at, at + PIECE_SIZE), at + PIECE_SIZE >= content.length);
    await breathe();
  }
  return pieces;
}

/** Date and time as a ZIP has them, in local time and to 2 seconds. */
function dosTime(date: Date): number {
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

/**
 * Makes a ZIP piece by piece, with only one file of it in memory at a time.
 *
 * fflate's own streaming writer leaves the sizes for after each file. Some readers
 * refuse that in files that aren't compressed, as photos are, and a backup that was
 * cut could not be followed from file to file. Its other writers need everything in
 * memory at once, or Web Workers, which phones don't have.
 */
export function createZipWriter(write: WriteBytes, date: Date): ZipWriter {
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  async function writeAll(pieces: readonly Uint8Array<ArrayBuffer>[]) {
    for (const piece of pieces) {
      await write(piece);
      offset += piece.length;
    }
  }

  return {
    async add(path, content, deflate) {
      const name = strToU8(path);
      const pieces = deflate ? await deflated(content) : [content];
      const packedSize = pieces.reduce((sum, { length }) => sum + length, 0);

      // The same 26 bytes are in both headers.
      const common = new DataView(new ArrayBuffer(26));
      common.setUint16(0, ZIP_VERSION, true);
      common.setUint16(2, UTF8_NAME, true);
      common.setUint16(4, deflate ? DEFLATED : STORED, true);
      common.setUint32(6, dosTime(date), true);
      common.setUint32(10, crc32(content), true);
      common.setUint32(14, packedSize, true);
      common.setUint32(18, content.length, true);
      common.setUint16(22, name.length, true);
      const shared = new Uint8Array(common.buffer);

      const local = new Uint8Array(LOCAL_HEADER.size + name.length);
      new DataView(local.buffer).setUint32(0, LOCAL_HEADER.signature, true);
      local.set(shared, 4);
      local.set(name, LOCAL_HEADER.size);

      const entry = new Uint8Array(DIRECTORY_ENTRY.size + name.length);
      const view = new DataView(entry.buffer);
      view.setUint32(0, DIRECTORY_ENTRY.signature, true);
      view.setUint16(4, ZIP_VERSION, true);
      entry.set(shared, 6);
      view.setUint32(42, offset, true);
      entry.set(name, DIRECTORY_ENTRY.size);
      directory.push(entry);

      await writeAll([local, ...pieces]);
    },
    async finish() {
      const start = offset;
      await writeAll(directory);
      const end = new DataView(new ArrayBuffer(DIRECTORY_END.size));
      end.setUint32(0, DIRECTORY_END.signature, true);
      end.setUint16(8, directory.length, true);
      end.setUint16(10, directory.length, true);
      end.setUint32(12, offset - start, true);
      end.setUint32(16, start, true);
      await writeAll([new Uint8Array(end.buffer)]);
    },
  };
}
