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
 * 310,000 of a million writes, as each upload is two, and 0.8 of 10 million reads. And within the 100,000
 * requests a day that all our Workers share, as a browser asks for permission before each one.
 */
export const DAILY_UPLOADS = { all: 5_000, space: 300 } as const;
export const DAILY_DOWNLOADS = { all: 25_000, space: 3_000 } as const;

/** Only one of this many downloads is written down, and counts as all of them: D1's rows are few. */
export const DOWNLOADS_PER_COUNT = 20;

/** How long an upload may take. A phone at 10 KB/s needs 6 minutes for the largest. */
export const UPLOAD_MS = 10 * 60_000;
/** When an upload that never ended counts as lost. Much longer than any may take. */
export const LOST_AFTER_MS = 60 * 60_000;

/**
 * How often a room looks for photos that nobody uses, at most, besides when something is deleted. Less
 * than a day, so that who opens the app every day at about the same time doesn't skip any.
 */
export const LOOK_EVERY_MS = 20 * 60 * 60_000;
/** How long a photo that no device has told of is kept (decision 0034). */
export const KEPT_WITHOUT_ROW_MS = 30 * 24 * 60 * 60_000;
/**
 * How often a room may look in a day (UTC), whatever starts it. Each time reads all its photos in D1, up to
 * 3,000 rows, and all rooms share 5 million a day. Without this, a space that deletes and deletes could use
 * them up. What is left waits for the next day.
 */
export const DAILY_LOOKS = 100;

/** Lost uploads that a cleanup looks for in R2, before it deletes them. Each is up to two reads. */
export const LOST_PER_CLEANUP = 200;
