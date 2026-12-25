/** What the browser says about the app's space. Both are rough: see `readSpaceUse`. */
export type SpaceUse = Readonly<{ usedBytes: number; limitBytes: number }>;

/**
 * From this share of the limit on, the app warns that space is running out.
 *
 * Recent versions of Chrome hide the real limit: they report the used space plus
 * up to 10 GiB, so this share is hardly ever reached there. A save that fails
 * still shows its own message.
 */
const LOW_SPACE_SHARE = 0.8;

const BYTES_PER_MB = 1_000_000;
const MB_PER_GB = 1000;

function isPositive(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

/**
 * The browser's estimate, or undefined if it can't be right. The app always has
 * something saved, so zero counts as wrong too. Using more than the limit is
 * possible, as browsers round both numbers.
 */
export function readSpaceUse({ usage, quota }: StorageEstimate): SpaceUse | undefined {
  return isPositive(usage) && isPositive(quota)
    ? { usedBytes: usage, limitBytes: quota }
    : undefined;
}

export function isSpaceLow({ usedBytes, limitBytes }: SpaceUse): boolean {
  return usedBytes >= limitBytes * LOW_SPACE_SHARE;
}

export type RoundedSpace = Readonly<{ amount: number; unit: 'MB' | 'GB' }>;

/** Rounded to whole MB, or to tenths of a GB. An amount of 0 means less than 1 MB. */
export function roundSpace(bytes: number): RoundedSpace {
  const megabytes = bytes < BYTES_PER_MB ? 0 : Math.round(bytes / BYTES_PER_MB);
  return megabytes < MB_PER_GB
    ? { amount: megabytes, unit: 'MB' }
    : { amount: Math.round((megabytes / MB_PER_GB) * 10) / 10, unit: 'GB' };
}
