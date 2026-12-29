import { Hono, type Context } from 'hono';
import { isDeviceId as isUuid } from '../guard/middleware';
import type { Database } from '../sync/database';
import { hashSecret, tokenFromHeader } from '../sync/secrets';
import { spaceOf } from '../sync/spaces';
import { type Bucket, filesOf } from './bucket';
import {
  askDownload,
  confirmUpload,
  countDownload,
  forgetStored,
  type PhotoId,
  reserveUpload,
} from './ledger';
import { COUNTED_AT_LEAST, UPLOAD_MS } from './limits';
import { readSizes, readStart, skipRest, storeFiles } from './upload';

export interface PhotoBindings {
  readonly DB: Database;
  readonly PHOTOS: Bucket;
}

type PhotoContext = Context<{ Bindings: PhotoBindings }>;

const STATUS = {
  invalid_photo_id: 400,
  invalid_thumbnail: 400,
  invalid_token: 401,
  photo_not_found: 404,
  busy: 409,
  length_required: 411,
  photo_too_large: 413,
  not_a_photo: 415,
  daily_limit: 429,
  shared_daily_limit: 429,
  not_stored: 503,
  photos_full: 507,
  space_photos_full: 507,
} as const;

/**
 * Whatever is stored, a browser never takes it for a page or a script. An id is
 * always the same picture, so it can be kept for good, but only by the device that asked, with its token.
 */
const PHOTO_HEADERS = {
  'Content-Type': 'image/jpeg',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cache-Control': 'private, max-age=31536000, immutable',
  Vary: 'Authorization',
};

const refuse = (c: PhotoContext, error: keyof typeof STATUS) =>
  c.json({ error }, STATUS[error], { 'Cache-Control': 'no-store' });

/** The photo of the address, in one form, as UUIDs ignore case. */
function photoIdIn(c: PhotoContext): string | undefined {
  const id = c.req.param('id');
  return isUuid(id) ? id.toLowerCase() : undefined;
}

async function download(c: PhotoContext, file: 'photo' | 'thumbnail'): Promise<Response> {
  const token = tokenFromHeader(c.req.header('Authorization'));
  if (!token) return refuse(c, 'invalid_token');
  const photoId = photoIdIn(c);
  if (!photoId) return refuse(c, 'invalid_photo_id');
  const { DB, PHOTOS } = c.env;
  const access = await askDownload(DB, await hashSecret(token), photoId);
  if ('error' in access) return refuse(c, access.error);

  const { spaceId, upload } = access;
  const stored = await PHOTOS.get(filesOf(spaceId, photoId)[file]);
  c.executionCtx.waitUntil(
    countDownload(DB, spaceId).catch(() => console.warn('Could not count a download')),
  );
  if (!stored) {
    if (upload !== undefined) await forgetStored(DB, { spaceId, photoId }, upload);
    return refuse(c, 'photo_not_found');
  }
  return c.body(stored.body, 200, { ...PHOTO_HEADERS, 'Content-Length': String(stored.size) });
}

/**
 * Photos of the sync spaces, in R2 (task S8). All need `Authorization: Bearer <token>`, and a device
 * only reaches those of its own space. The id is a UUID that the app makes for each photo, never for a
 * recipe. **An id must always be the same picture**: whoever has it keeps it for good, and if two
 * devices upload one id at once, either file of either may stay.
 * - PUT /photos/:id?thumbnail=<bytes>: the thumbnail and then the photo, both JPEG, in one body.
 *   Replies 204 once both are stored, also if they already were. Only then may other devices be told.
 *   After any error the same request can be repeated.
 * - GET /photos/:id and GET /photos/:id/thumbnail: the picture. 404 `photo_not_found` can also mean that
 *   it isn't there yet.
 * Errors come as `{ error }` (`STATUS`). Limits: limits.ts.
 */
export function createPhotoRoutes() {
  const routes = new Hono<{ Bindings: PhotoBindings }>();

  routes.put('/:id', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    if (!token) return refuse(c, 'invalid_token');
    const photoId = photoIdIn(c);
    if (!photoId) return refuse(c, 'invalid_photo_id');
    const sizes = readSizes(c.req.header('Content-Length'), c.req.query('thumbnail'));
    if ('error' in sizes) return refuse(c, sizes.error);
    const { DB, PHOTOS } = c.env;
    // Nothing of the body is read for a stranger. The reservation checks the token again.
    const spaceId = await spaceOf(DB, token);
    if (!spaceId) return refuse(c, 'invalid_token');

    const { body } = c.req.raw;
    const signal = AbortSignal.timeout(UPLOAD_MS);
    const start = body && (await readStart(body, sizes.thumbnail, signal).catch(() => undefined));
    if (!start) {
      if (body) await skipRest(body, signal);
      return refuse(c, 'not_a_photo');
    }

    const photo: PhotoId = { spaceId, photoId };
    const answer = await reserveUpload(DB, {
      ...photo,
      tokenHash: await hashSecret(token),
      bytes: Math.max(COUNTED_AT_LEAST, sizes.thumbnail + sizes.photo),
    });
    if (answer !== 'reserved') {
      await skipRest(body, signal);
      return answer === 'stored' ? c.body(null, 204) : refuse(c, answer);
    }

    const files = filesOf(spaceId, photoId);
    const storing = storeFiles(PHOTOS, files, start, body, sizes.photo, signal)
      .then(async () => {
        if (await confirmUpload(DB, photo)) return true;
        await PHOTOS.delete(Object.values(files)); // The space was deleted meanwhile.
        return false;
      })
      .catch(() => {
        // Usually the device left halfway. Its bytes stay reserved for another try or the cleanup.
        console.warn('Could not store a photo');
        return false;
      });
    c.executionCtx.waitUntil(storing); // Also if the caller hangs up once all has arrived.
    return (await storing) ? c.body(null, 204) : refuse(c, 'not_stored');
  });

  routes.get('/:id', (c) => download(c, 'photo'));
  routes.get('/:id/thumbnail', (c) => download(c, 'thumbnail'));

  return routes;
}
