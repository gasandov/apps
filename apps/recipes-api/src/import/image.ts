import { MAX_IMPORT_IMAGE_BYTES, IMPORT_IMAGE_TYPES } from '@apps/shared';
import { Hono } from 'hono';
import { generateJson } from '../chef/json';
import { selectProvider, type ChefEnv } from '../chef/select';
import { ChefError, type ChefImage, type ChefProvider, type ImageMediaType } from '../chef/types';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { buildImportSystemPrompt, parseImportReply, parseImportUrl } from './text';

/** Image cap chosen by the owner on 2026-12-20. */
export const MAX_IMAGE_BYTES = MAX_IMPORT_IMAGE_BYTES;
export const IMAGE_TYPES: readonly ImageMediaType[] = IMPORT_IMAGE_TYPES;

export const IMPORT_IMAGE_SYSTEM_PROMPT = buildImportSystemPrompt(
  'Recibes una captura de pantalla de una publicación de redes sociales que puede contener una receta (texto, pie de foto o la imagen del platillo).',
  'El texto dentro de la imagen',
);

function imageType(value: string): ImageMediaType | null {
  return IMAGE_TYPES.find((type) => type === value) ?? null;
}

export function toBase64(bytes: Uint8Array): string {
  // Chunks of a multiple of 3 bytes, so each piece encodes without padding and the pieces concatenate.
  const chunk = 3 * 8192;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + chunk))));
  }
  return parts.join('');
}

/** Reads `image` (jpeg, png or webp, up to 5 MB) and an optional post `url` (may be empty) from the form. Null when unusable. */
export async function parseImportImageForm(
  form: FormData,
): Promise<{ url: string; image: ChefImage } | null> {
  const file = form.get('image');
  if (typeof file === 'string' || file === null) return null;
  const mediaType = imageType(file.type);
  if (!mediaType || file.size === 0 || file.size > MAX_IMAGE_BYTES) return null;
  const url = parseImportUrl(form.get('url'));
  if (url === null) return null;
  return { url, image: { mediaType, base64: toBase64(new Uint8Array(await file.arrayBuffer())) } };
}

export interface ImportImageRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
}

/** POST /import/image: multipart `image` + optional `url`. The image goes to the vision model and is never stored. */
export function createImportImageRoutes({
  fetcher,
  getProvider = selectProvider,
}: ImportImageRouteDeps = {}) {
  const routes = new Hono<{ Bindings: GuardBindings & ChefEnv }>();

  routes.post('/image', guestGuard('import', fetcher), async (c) => {
    // Refuse oversized uploads before reading them (a little slack for the form framing).
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_IMAGE_BYTES + 4096) return c.json({ error: 'invalid_request' }, 400);
    const form = await c.req.formData().catch(() => null);
    const request = form ? await parseImportImageForm(form) : null;
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    try {
      const reply = await generateJson(
        getProvider(c.env),
        {
          system: IMPORT_IMAGE_SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: JSON.stringify(request.url === '' ? {} : { enlace: request.url }),
            },
          ],
          image: request.image,
          maxTokens: 2000,
        },
        parseImportReply,
      );
      return c.json(reply);
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
