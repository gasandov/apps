import { Inflate, strFromU8 } from 'fflate';

import { createBreather } from './breather';
import { crc32 } from './crc32';
import { BACKUP_LIMITS } from './limits';
import {
  DEFLATED,
  DIRECTORY_END,
  DIRECTORY_ENTRY,
  ENCRYPTED,
  LOCAL_HEADER,
  SIZES_AFTER,
  STORED,
  UTF8_NAME,
} from './zip-format';

/** A file read by parts, so that a large one is never whole in memory. */
export type ByteSource = Readonly<{
  size: number;
  /** The bytes from `start` on, fewer if the file ends before. */
  read: (start: number, length: number) => Promise<Uint8Array<ArrayBuffer>>;
}>;

export type ZipEntry = Readonly<{
  path: string;
  flags: number;
  method: number;
  crc: number;
  packedSize: number;
  size: number;
  /** Where its local header starts. */
  offset: number;
}>;

/** What is wrong with a ZIP or with one of its files. */
export class ZipError extends Error {
  constructor(readonly problem: 'notZip' | 'damaged' | 'tooBig') {
    super(`The ZIP can't be read: ${problem}`);
    this.name = 'ZipError';
  }
}

export type Zip = Readonly<{
  /** By path. If a path is repeated, its first file. */
  entries: ReadonlyMap<string, ZipEntry>;
  /** Its list of files is missing or wrong, so it has only what could be found without it. */
  isCut: boolean;
}>;

/** The longest comment that a ZIP can end with. */
const MAX_COMMENT = 0xffff;

/** Compressed data grows up to 1,032 times, so this gives at most 16 MB before the size is checked. */
const PIECE_SIZE = 16 * 1024;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function readExactly(source: ByteSource, start: number, length: number) {
  const bytes = await source.read(start, length);
  if (bytes.length !== length) {
    throw new ZipError('damaged');
  }
  return bytes;
}

/** The 26 bytes that both headers of a file have, from `at` on. */
function readCommon(view: DataView, at: number) {
  return {
    flags: view.getUint16(at + 2, true),
    method: view.getUint16(at + 4, true),
    crc: view.getUint32(at + 10, true),
    packedSize: view.getUint32(at + 14, true),
    size: view.getUint32(at + 18, true),
    nameLength: view.getUint16(at + 22, true),
    extraLength: view.getUint16(at + 24, true),
  };
}

const readName = (bytes: Uint8Array, flags: number) => strFromU8(bytes, (flags & UTF8_NAME) === 0);

/** The list of files at the end of the ZIP. Undefined if it isn't there or makes no sense. */
async function readDirectory(source: ByteSource): Promise<ZipEntry[] | undefined> {
  const tailSize = Math.min(source.size, DIRECTORY_END.size + MAX_COMMENT);
  const tail = viewOf(await readExactly(source, source.size - tailSize, tailSize));
  let end = tailSize - DIRECTORY_END.size;
  while (end >= 0 && tail.getUint32(end, true) !== DIRECTORY_END.signature) {
    end--;
  }
  if (end < 0) {
    return undefined;
  }
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (count > BACKUP_LIMITS.entries || size > BACKUP_LIMITS.directoryBytes) {
    throw new ZipError('tooBig');
  }
  if (start + size > source.size) {
    return undefined;
  }

  const bytes = await readExactly(source, start, size);
  const view = viewOf(bytes);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let index = 0; index < count; index++) {
    if (
      at + DIRECTORY_ENTRY.size > size ||
      view.getUint32(at, true) !== DIRECTORY_ENTRY.signature
    ) {
      return undefined;
    }
    const { nameLength, extraLength, ...common } = readCommon(view, at + 6);
    const nameStart = at + DIRECTORY_ENTRY.size;
    entries.push({
      ...common,
      path: readName(bytes.subarray(nameStart, nameStart + nameLength), common.flags),
      offset: view.getUint32(at + 42, true),
    });
    at = nameStart + nameLength + extraLength + view.getUint16(at + 32, true);
  }
  return entries;
}

/** The files found by going from one to the next, up to where the ZIP was cut. */
async function followEntries(source: ByteSource): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + LOCAL_HEADER.size <= source.size && entries.length < BACKUP_LIMITS.entries) {
    const header = viewOf(await readExactly(source, offset, LOCAL_HEADER.size));
    if (header.getUint32(0, true) !== LOCAL_HEADER.signature) {
      break;
    }
    const { nameLength, extraLength, ...common } = readCommon(header, 4);
    const nameStart = offset + LOCAL_HEADER.size;
    const next = nameStart + nameLength + extraLength + common.packedSize;
    // Another program packed it and doesn't say here where the next file starts.
    if ((common.flags & SIZES_AFTER) !== 0 || next > source.size) {
      break;
    }
    const name = await readExactly(source, nameStart, nameLength);
    entries.push({ ...common, path: readName(name, common.flags), offset });
    offset = next;
  }
  return entries;
}

/** Reads which files a ZIP has, without unpacking any. Rejects with a `ZipError`. */
export async function openZip(source: ByteSource): Promise<Zip> {
  if (source.size > BACKUP_LIMITS.totalBytes) {
    throw new ZipError('tooBig');
  }
  const start = await source.read(0, 4);
  if (start.length < 4 || viewOf(start).getUint32(0, true) !== LOCAL_HEADER.signature) {
    throw new ZipError('notZip');
  }
  const listed = source.size < DIRECTORY_END.size ? undefined : await readDirectory(source);
  const entries = new Map<string, ZipEntry>();
  for (const entry of listed ?? (await followEntries(source))) {
    if (!entries.has(entry.path)) {
      entries.set(entry.path, entry);
    }
  }
  return { entries, isCut: listed === undefined };
}

/** Unpacks, and stops as soon as there is more than the entry said. */
async function inflate(packed: Uint8Array, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const breathe = createBreather();
  const pieces: Uint8Array[] = [];
  let length = 0;
  const inflater = new Inflate((piece) => {
    length += piece.length;
    if (length > size) {
      throw new ZipError('damaged');
    }
    pieces.push(piece);
  });
  for (let at = 0; at < packed.length; at += PIECE_SIZE) {
    inflater.push(packed.subarray(at, at + PIECE_SIZE), at + PIECE_SIZE >= packed.length);
    await breathe();
  }
  const content = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    content.set(piece, at);
    at += piece.length;
  }
  return content;
}

/** fflate has errors of its own for data that it can't unpack. */
function throwZipError(error: unknown): never {
  throw error instanceof ZipError ? error : new ZipError('damaged');
}

/**
 * The content of one file, checked. Rejects with a `ZipError` if it takes more than
 * `maxBytes` or isn't what was packed.
 */
export async function readEntry(
  source: ByteSource,
  entry: ZipEntry,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Math.max(entry.size, entry.packedSize) > maxBytes) {
    throw new ZipError('tooBig');
  }
  const header = viewOf(await readExactly(source, entry.offset, LOCAL_HEADER.size));
  if (
    header.getUint32(0, true) !== LOCAL_HEADER.signature ||
    (entry.flags & ENCRYPTED) !== 0 ||
    (entry.method !== STORED && entry.method !== DEFLATED)
  ) {
    throw new ZipError('damaged');
  }
  // Its extra data may differ from that in the list of files.
  const { nameLength, extraLength } = readCommon(header, 4);
  const start = entry.offset + LOCAL_HEADER.size + nameLength + extraLength;
  const packed = await readExactly(source, start, entry.packedSize);
  const content =
    entry.method === STORED ? packed : await inflate(packed, entry.size).catch(throwZipError);
  if (content.length !== entry.size || crc32(content) !== entry.crc) {
    throw new ZipError('damaged');
  }
  return content;
}
