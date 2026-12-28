import { type AppStore, createAppStore } from '@/store/create-store';
import { createDeviceStorage } from '@/store/device-storage';
import { exportContent, mergeContent } from '@/store/mergeable-content';
import { now } from '@/store/__tests__/sync-helpers';

import { type OpenBackup, readBackup } from '../read-backup';
import { writeBackup } from '../write-backup';
import type { ByteSource } from '../zip-reader';
import { createZipWriter } from '../zip-writer';

type Bytes = Uint8Array<ArrayBuffer>;

/** The start of a JPEG of this size, and then `seed` as its content. */
export function fakePhoto(seed = 1, { width = 1600, height = 1200, bytes = 200 } = {}): Bytes {
  const photo = new Uint8Array(bytes).fill(seed);
  const view = new DataView(photo.buffer);
  view.setUint16(0, 0xffd8);
  // A block to skip, and then the one with the size.
  view.setUint16(2, 0xffe0);
  view.setUint16(4, 4);
  view.setUint16(8, 0xffc0);
  view.setUint16(10, 17);
  view.setUint16(13, height);
  view.setUint16(15, width);
  return photo;
}

/** Keeps what is written to it. */
export function memoryFile() {
  const pieces: Bytes[] = [];
  return {
    async write(piece: Bytes) {
      pieces.push(new Uint8Array(piece));
    },
    bytes: (): Bytes => new Uint8Array(Buffer.concat(pieces)),
  };
}

export function sourceOf(bytes: Bytes): ByteSource {
  return { size: bytes.length, read: async (start, length) => bytes.slice(start, start + length) };
}

/** The photos of a device, instead of its files. */
export function fakePhotos() {
  const photos = new Map<string, Bytes>();
  let last = 0;
  return {
    photos,
    readPhoto: async (uri: string) => photos.get(uri),
    async restorePhoto(bytes: Bytes): Promise<string | undefined> {
      const uri = `photo:restored-${++last}`;
      photos.set(uri, bytes);
      return uri;
    },
    removePhoto: (uri: string) => void photos.delete(uri),
  };
}

export async function backupOf(
  store: AppStore,
  readPhoto: (uri: string) => Promise<Bytes | undefined> = async () => undefined,
): Promise<Bytes> {
  const file = memoryFile();
  await writeBackup({ store, readPhoto, write: file.write, now });
  return file.bytes();
}

export async function openBackup(bytes: Bytes): Promise<OpenBackup> {
  const reading = await readBackup(sourceOf(bytes));
  if (!reading.ok) {
    throw new Error(`Not readable: ${reading.problem}`);
  }
  return reading.backup;
}

/** A ZIP with these files. Text is compressed. */
export async function zipOf(files: Readonly<Record<string, string | Bytes>>): Promise<Bytes> {
  const file = memoryFile();
  const zip = createZipWriter(file.write, new Date(2026, 11, 27));
  for (const [path, content] of Object.entries(files)) {
    const isText = typeof content === 'string';
    await zip.add(path, isText ? new Uint8Array(Buffer.from(content)) : content, isText);
  }
  await zip.finish();
  return file.bytes();
}

/** The app's real storage over a disk that can be full. */
export async function openDevice(disk: { text?: string; isFull?: boolean } = {}) {
  const store = createAppStore(undefined, now);
  const files = fakePhotos();
  const storage = createDeviceStorage(
    store,
    () => ({
      async load() {
        if (disk.text !== undefined) {
          await mergeContent(store, disk.text);
        }
      },
      async save() {
        if (disk.isFull === true) {
          throw new Error('The disk is full');
        }
        disk.text = exportContent(store).text;
      },
      close: () => undefined,
    }),
    () => undefined,
    files.removePhoto,
  );
  await storage.start(() => undefined);
  return { store, storage, disk, ...files };
}

/**
 * The same small backup, of a recipe with a photo, packed by other programs:
 * - `ditto`: `ditto -c -k --keepParent` of a Mac, inside a folder. Has other extra data
 *   in the header of each file than in the list of files, and the sizes after each file.
 * - `comments`: Python's `zipfile`, with a comment in each file.
 * - `zip64`: the same with `ZIP64_LIMIT` lowered, so that the numbers are in ZIP64. In the
 *   usual end they were replaced with ones, as programs do when they don't fit.
 */
export const PACKED_BY_OTHERS = {
  ditto: Buffer.from(
    'UEsDBAoAAAAAABe5m10AAAAAAAAAAAAAAAAIABAAcmVjZXRhcy9VWAwA3e4xa93uMWv1AQAAUEsDBAoAAAAAABe5m1' +
      '0AAAAAAAAAAAAAAAAOABAAcmVjZXRhcy9mb3Rvcy9VWAwA3e4xa93uMWv1AQAAUEsDBBQACAAIABe5m10AAAAAAAAA' +
      'AAAAAAATABAAcmVjZXRhcy9mb3Rvcy9hLmpwZ1VYDADd7jFr3e4xa/UBAAD7f+P/AwYWVtb/BxgEOVg2sDmwEg8AUE' +
      'sHCOsSFVkWAAAAPAAAAFBLAwQUAAgACAAXuZtdAAAAAAAAAAAAAAAAFAAQAHJlY2V0YXMvcmVjZXRhcy5qc29uVVgM' +
      'AN3uMWvd7jFr9QEAADWNvQ6DMAyE38VzQk1UdcjWZ6BTK4ZADE1/SJQYFsS711StdJLv5O90Kwwxvx2DhUx9SFR05/' +
      'rnnEDBQrmEOIGt1f8J9rZC8EIHr2thOPCLJDYxOYmdK9RQXsI0CntUMCfvmPx5HzBoThprjeaCaL+qEPEqPeEz+UAT' +
      '7xOtgsKUfjbdI0epD3LKwVWPNMLWbh9QSwcIoxxP45EAAAC6AAAAUEsBAhUDCgAAAAAAF7mbXQAAAAAAAAAAAAAAAA' +
      'gADAAAAAAAAAAAQO1BAAAAAHJlY2V0YXMvVVgIAN3uMWvd7jFrUEsBAhUDCgAAAAAAF7mbXQAAAAAAAAAAAAAAAA4A' +
      'DAAAAAAAAAAAQO1BNgAAAHJlY2V0YXMvZm90b3MvVVgIAN3uMWvd7jFrUEsBAhUDFAAIAAgAF7mbXesSFVkWAAAAPA' +
      'AAABMADAAAAAAAAAAAQKSBcgAAAHJlY2V0YXMvZm90b3MvYS5qcGdVWAgA3e4xa93uMWtQSwECFQMUAAgACAAXuZtd' +
      'oxxP45EAAAC6AAAAFAAMAAAAAAAAAABApIHZAAAAcmVjZXRhcy9yZWNldGFzLmpzb25VWAgA3e4xa93uMWtQSwUGAA' +
      'AAAAQABAAlAQAAvAEAAAAA',
    'base64',
  ),
  comments: Buffer.from(
    'UEsDBBQAAAAIAABQm12jHE/jkQAAALoAAAAMAAAAcmVjZXRhcy5qc29uNY29DoMwDITfxXNCTVR1yNZnoFMrhkAMTX' +
      '9IlBgWxLvXVK10ku/k73QrDDG/HYOFTH1IVHTn+uecQMFCuYQ4ga3V/wn2tkLwQgeva2E48IskNjE5iZ0r1FBewjQK' +
      'e1QwJ++Y/HkfMGhOGmuN5oJov6oQ8So94TP5QBPvE62CwpR+Nt0jR6kPcsrBVY80wtZuH1BLAwQUAAAACAAAUJtd6x' +
      'IVWRYAAAA8AAAACwAAAGZvdG9zL2EuanBn+3/j/wMGFlbW/wcYBDlYNrA5sBIPAFBLAQIUAxQAAAAIAABQm12jHE/j' +
      'kQAAALoAAAAMAAAAFQAAAAAAAACAAQAAAAByZWNldGFzLmpzb25ub3RhIGRlIG90cm8gcHJvZ3JhbWFQSwECFAMUAA' +
      'AACAAAUJtd6xIVWRYAAAA8AAAACwAAABUAAAAAAAAAgAG7AAAAZm90b3MvYS5qcGdub3RhIGRlIG90cm8gcHJvZ3Jh' +
      'bWFQSwUGAAAAAAIAAgCdAAAA+gAAAAAA',
    'base64',
  ),
  zip64: Buffer.from(
    'UEsDBC0AAAAIAABQm12jHE/j//////////8MABQAcmVjZXRhcy5qc29uAQAQALoAAAAAAAAAkQAAAAAAAAA1jb0Ogz' +
      'AMhN/Fc0JNVHXI1megUyuGQAxNf0iUGBbEu9dUrXSS7+TvdCsMMb8dg4VMfUhUdOf655xAwUK5hDiBrdX/Cfa2QvBC' +
      'B69rYTjwiyQ2MTmJnSvUUF7CNAp7VDAn75j8eR8waE4aa43mgmi/qhDxKj3hM/lAE+8TrYLClH423SNHqQ9yysFVjz' +
      'TC1m4fUEsDBC0AAAAIAABQm13rEhVZ//////////8LABQAZm90b3MvYS5qcGcBABAAPAAAAAAAAAAWAAAAAAAAAPt/' +
      '4/8DBhZW1v8HGAQ5WDawObASDwBQSwECLQMtAAAACAAAUJtdoxxP4///////////DAAUABUAAAAAAAAAgAEAAAAAcm' +
      'VjZXRhcy5qc29uAQAQALoAAAAAAAAAkQAAAAAAAABub3RhIGRlIG90cm8gcHJvZ3JhbWFQSwECLQMtAAAACAAAUJtd' +
      '6xIVWf//////////CwAcABUAAAAAAAAAgAH/////Zm90b3MvYS5qcGcBABgAPAAAAAAAAAAWAAAAAAAAAM8AAAAAAA' +
      'AAbm90YSBkZSBvdHJvIHByb2dyYW1hUEsGBiwAAAAAAAAALQAtAAAAAAAAAAAAAgAAAAAAAAACAAAAAAAAAM0AAAAA' +
      'AAAAIgEAAAAAAABQSwYHAAAAAO8BAAAAAAAAAQAAAFBLBQYAAAAA////////////////AAA=',
    'base64',
  ),
};
