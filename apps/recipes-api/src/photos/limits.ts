/** The most that a photo and its thumbnail may weigh. The app's own are about 500 and 80 KB. */
export const MAX_PHOTO = 3_000_000;
export const MAX_THUMBNAIL = 500_000;

/** What a photo counts for at least, so that a space can't have a huge number of tiny ones. */
export const COUNTED_AT_LEAST = 200_000;

/** All photos together. R2 gives 10 GB free and has no way to stop there by itself. */
export const MAX_TOTAL = 8_000_000_000;
/** About 1,000 photos: more than the recipes that fit in a space. */
export const MAX_SPACE = 600_000_000;

/**
 * Per day (UTC), for everyone and for each space. They also keep the month within what R2 gives free:
 * 310,000 of a million writes, as each upload is two, and 1.6 of 10 million reads.
 */
export const DAILY_UPLOADS = { all: 5_000, space: 300 } as const;
export const DAILY_DOWNLOADS = { all: 50_000, space: 3_000 } as const;

/** Only one of this many downloads is written down, and counts as all of them: D1's rows are few. */
export const DOWNLOADS_PER_COUNT = 20;

/** How long an upload may take. A phone at 10 KB/s needs 6 minutes for the largest. */
export const UPLOAD_MS = 10 * 60_000;
/** When an upload that never ended counts as lost. Much longer than any may take. */
export const LOST_AFTER_MS = 60 * 60_000;
