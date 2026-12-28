import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';

import type { ByteSource } from './zip-reader';
import type { WriteBytes } from './zip-writer';

/** A backup being made. */
export type BackupTarget = Readonly<{
  write: WriteBytes;
  /** Call it once everything is written. */
  finish: () => Promise<FinishedBackup>;
  /** Throws away what was written. */
  cancel: () => void;
}>;

export type FinishedBackup = Readonly<{
  /**
   * Phones: opens the system's sheet to save or send the file, which doesn't tell what
   * the person did. Web: downloads it.
   */
  share: () => Promise<void>;
}>;

export type PickedFile = ByteSource &
  Readonly<{
    name: string;
    /** Frees the file. Call it when nothing more will be read. */
    close: () => void;
  }>;

/** Starts a backup file with this name. */
export function createBackupTarget(name: string): BackupTarget {
  // The last backup stays in the cache, as the app it was sent to may still be reading it.
  const folder = new Directory(Paths.cache, 'backups');
  if (folder.exists) {
    folder.delete();
  }
  folder.create({ intermediates: true });
  const file = new File(folder, name);
  file.create();
  const handle = file.open(FileMode.WriteOnly);
  return {
    write: (bytes) => handle.writeBytes(bytes),
    async finish() {
      handle.close();
      return {
        share: () =>
          shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive' }),
      };
    },
    cancel() {
      handle.close();
      file.delete();
    },
  };
}

/** Lets the person pick a file. Undefined if they don't. */
export async function pickBackupFile(): Promise<PickedFile | undefined> {
  // Any type: some apps give a ZIP another one, and then it could not be picked.
  const { assets } = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
  const [asset] = assets ?? [];
  if (asset === undefined) {
    return undefined;
  }
  const file = new File(asset.uri);
  const handle = file.open(FileMode.ReadOnly);
  return {
    name: asset.name,
    size: file.size,
    read(start, length) {
      handle.offset = start;
      return handle.readBytes(length);
    },
    close() {
      handle.close();
      file.delete(); // Only the copy in the cache.
    },
  };
}
