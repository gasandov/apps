import type { BackupTarget } from './backup-file';
import { createPickedFile, type PickedFile } from './picked-file';

/**
 * The address of the last backup. It is freed only when another one is made: nothing
 * tells when a download ends, and the person may take long to accept it.
 */
let lastUrl: string | undefined;

function freeLastUrl() {
  if (lastUrl !== undefined) {
    URL.revokeObjectURL(lastUrl);
    lastUrl = undefined;
  }
}

/** Starts a backup file with this name. */
export function createBackupTarget(name: string): BackupTarget {
  freeLastUrl();
  // As Blobs, the browser may keep them on disk instead of in memory.
  const pieces: Blob[] = [];
  return {
    async write(bytes) {
      pieces.push(new Blob([bytes]));
    },
    async finish() {
      const file = new Blob(pieces, { type: 'application/zip' });
      let url: string | undefined;
      return {
        async share() {
          if (url === undefined || url !== lastUrl) {
            freeLastUrl();
            url = URL.createObjectURL(file);
            lastUrl = url;
          }
          const link = document.createElement('a');
          link.href = url;
          link.download = name;
          document.body.append(link); // Some browsers ignore a link that isn't in the page.
          link.click();
          link.remove();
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
    // Any type: a backup may have lost its name or its type on the way here, and
    // `readBackup` says what isn't one.
    const input = document.createElement('input');
    input.type = 'file';
    input.hidden = true;
    const finish = (file: File | undefined) => {
      input.remove();
      resolve(file && createPickedFile(file.name, partsOf(file), () => undefined));
    };
    input.addEventListener('cancel', () => finish(undefined));
    input.addEventListener('change', () => finish(input.files?.[0]));
    document.body.append(input); // Safari may forget one that isn't in the page.
    input.click();
  });
}

const partsOf = (file: File) => ({
  size: file.size,
  read: async (start: number, length: number) =>
    new Uint8Array(await file.slice(start, start + length).arrayBuffer()),
});
