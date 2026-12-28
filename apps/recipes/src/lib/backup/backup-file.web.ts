import type { BackupTarget, PickedFile } from './backup-file';

/** How long the browser has to start a download before its data is freed. */
const DOWNLOAD_STARTS_MS = 60_000;

/** Starts a backup file with this name. */
export function createBackupTarget(name: string): BackupTarget {
  // As Blobs, the browser may keep them on disk instead of in memory.
  const pieces: Blob[] = [];
  return {
    async write(bytes) {
      pieces.push(new Blob([bytes]));
    },
    async finish() {
      const file = new Blob(pieces, { type: 'application/zip' });
      return {
        async share() {
          const url = URL.createObjectURL(file);
          const link = document.createElement('a');
          link.href = url;
          link.download = name;
          document.body.append(link); // Some browsers ignore a link that isn't in the page.
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_STARTS_MS);
        },
      };
    },
    cancel() {
      pieces.length = 0;
    },
  };
}

/**
 * Lets the person pick a file. Undefined if they don't. Call it right after a press,
 * or the browser won't open the picker. A few old browsers don't tell that it was
 * closed: there this never ends, so don't block the screen while it is open.
 */
export function pickBackupFile(): Promise<PickedFile | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.addEventListener('cancel', () => resolve(undefined));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      resolve(
        file && {
          name: file.name,
          size: file.size,
          read: async (start, length) =>
            new Uint8Array(await file.slice(start, start + length).arrayBuffer()),
          close: () => undefined,
        },
      );
    });
    input.click();
  });
}
