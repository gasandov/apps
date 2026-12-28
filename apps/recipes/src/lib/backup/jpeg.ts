import { BACKUP_LIMITS } from './limits';

/** Blocks with the size are 0xc0 to 0xcf, except these, which hold other data. */
const NOT_A_SIZE: readonly number[] = [0xc4, 0xc8, 0xcc];

/** The size of a JPEG picture as its header says it, or undefined if it isn't one. Draws nothing. */
export function jpegSize(
  bytes: Uint8Array,
): Readonly<{ width: number; height: number }> | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) {
    return undefined;
  }
  // A list of blocks: 0xff, the kind, and the length, which counts itself.
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const kind = view.getUint8(at + 1);
    if (kind >= 0xc0 && kind <= 0xcf && !NOT_A_SIZE.includes(kind)) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    // 0xff before a block is only filler.
    at += kind === 0xff ? 1 : 2 + view.getUint16(at + 2);
  }
  return undefined;
}

/** Whether a photo can go in a backup and come out of it. The app keeps all of them as JPEG. */
export function isBackupPhoto(bytes: Uint8Array): boolean {
  const { width = 0, height = 0 } = jpegSize(bytes) ?? {};
  return (
    bytes.length <= BACKUP_LIMITS.photoBytes &&
    Math.min(width, height) > 0 &&
    Math.max(width, height) <= BACKUP_LIMITS.photoSide
  );
}
