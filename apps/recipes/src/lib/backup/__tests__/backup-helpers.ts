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
