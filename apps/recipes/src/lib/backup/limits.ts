type LimitName =
  | 'totalBytes'
  | 'textBytes'
  | 'textLists'
  | 'photoBytes'
  | 'photoSide'
  | 'entries'
  | 'directoryBytes'
  | 'rows';

export type BackupLimits = Readonly<Record<LimitName, number>>;

/**
 * How large a backup can be. They protect the device from a file made to fill its
 * memory or its disk, and are far above any real backup: 1,000 full recipes with a
 * photo each take about 4 MB of text and 500 MB of photos. What makes a backup
 * keeps to them too, so that every backup can be read.
 */
export const BACKUP_LIMITS: BackupLimits = {
  /** The ZIP, and all that is unpacked from it. Half of what a ZIP without extensions can hold. */
  totalBytes: 2 * 1024 ** 3,
  /** The text with the recipes: some 7,500 full ones. It has to fit in memory whole. */
  textBytes: 32 * 1024 ** 2,
  /**
   * Opening brackets in that text, counted before it is read: a text of nothing but
   * `{}` takes 30 times its size in memory. A full recipe has about 25.
   */
  textLists: 1_000_000,
  /** One photo. The app keeps them at 1600 px, which takes less than 2 MB. */
  photoBytes: 10 * 1024 ** 2,
  /** Longest side of a photo. A small file can hold a picture that takes gigabytes once drawn. */
  photoSide: 4096,
  /** Files in the ZIP: one per photo, and room for what a computer adds when it packs it again. */
  entries: 20_000,
  /** The ZIP's own list of its files: up to 1,000 bytes for each one, when they take about 100. */
  directoryBytes: 20 * 1024 ** 2,
  /** Recipes, ingredient lines, steps and dishes together. 1,000 full recipes have about 25,000. */
  rows: 500_000,
};
