import { Inflate, strFromU8 } from 'fflate';

import { BACKUP_LIMITS } from './limits';
import {
  crc32,
  createBreather,
  DEFLATED,
  DIRECTORY_END,
  DIRECTORY_ENTRY,
  ELSEWHERE_16,
  ELSEWHERE_32,
  ENCRYPTED,
  LOCAL_HEADER,
  SIZES_AFTER,
  STORED,
  UTF8_NAME,
  ZIP64_END,
  ZIP64_EXTRA,
  ZIP64_LOCATOR,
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
  // The numbers come from the file, so they may point anywhere.
  const bytes = start + length <= source.size ? await source.read(start, length) : undefined;
  if (bytes?.length !== length) {
    throw new ZipError('damaged');
  }
  return bytes;
}

/** A number of 8 bytes. Exact up to 9,000 TB, and any larger one is past the end of the file. */
const readUint64 = (view: DataView, at: number) =>
  view.getUint32(at + 4, true) * 2 ** 32 + view.getUint32(at, true);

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

/** The path of a file. Some programs for Windows separate its folders with `\\`. */
const readName = (bytes: Uint8Array, flags: number) =>
  strFromU8(bytes, (flags & UTF8_NAME) === 0).replaceAll('\\', '/');

type DirectoryPlace = Readonly<{ count: number; size: number; start: number }>;

/** Where the ZIP64 end says that the list of files is. `end` is where the usual one starts. */
async function readZip64End(source: ByteSource, end: number): Promise<DirectoryPlace | undefined> {
  const locatorStart = end - ZIP64_LOCATOR.size;
  if (locatorStart < 0) {
    return undefined;
  }
  const locator = viewOf(await readExactly(source, locatorStart, ZIP64_LOCATOR.size));
  if (locator.getUint32(0, true) !== ZIP64_LOCATOR.signature) {
    return undefined;
  }
  const view = viewOf(await readExactly(source, readUint64(locator, 8), ZIP64_END.size));
  return view.getUint32(0, true) === ZIP64_END.signature
    ? { count: readUint64(view, 32), size: readUint64(view, 40), start: readUint64(view, 48) }
    : undefined;
}

/** The numbers of an entry, with those that are in its ZIP64 extra data instead of in their place. */
function withZip64<Numbers extends Pick<ZipEntry, 'size' | 'packedSize' | 'offset'>>(
  numbers: Numbers,
  extra: DataView,
): Numbers {
  let at = 0;
  while (at + 4 <= extra.byteLength && extra.getUint16(at, true) !== ZIP64_EXTRA) {
    at += 4 + extra.getUint16(at + 2, true);
  }
  at += 4;
  // Only has those that are missing, in this order.
  const read = (number: number) => {
    if (number !== ELSEWHERE_32 || at + 8 > extra.byteLength) {
      return number;
    }
    at += 8;
    return readUint64(extra, at - 8);
  };
  const size = read(numbers.size);
  const packedSize = read(numbers.packedSize);
  return { ...numbers, size, packedSize, offset: read(numbers.offset) };
}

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
  const place = {
    count: tail.getUint16(end + 10, true),
    size: tail.getUint32(end + 12, true),
    start: tail.getUint32(end + 16, true),
  };
  const isElsewhere =
    place.count === ELSEWHERE_16 || Math.max(place.size, place.start) === ELSEWHERE_32;
  const { count, size, start } =
    (isElsewhere ? await readZip64End(source, source.size - tailSize + end) : undefined) ?? place;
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
    const extraStart = nameStart + nameLength;
    const extraEnd = extraStart + extraLength;
    const path = readName(bytes.subarray(nameStart, extraStart), common.flags);
    const entry = { ...common, path, offset: view.getUint32(at + 42, true) };
    entries.push(withZip64(entry, viewOf(bytes.subarray(extraStart, extraEnd))));
    at = extraEnd + view.getUint16(at + 32, true);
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
