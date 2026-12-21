import { IMPORT_AUDIO_TYPES, MAX_IMPORT_AUDIO_BYTES } from '@apps/shared';
import { Hono } from 'hono';
import { selectProvider, type ChefEnv } from '../chef/select';
import { ChefError, type ChefProvider } from '../chef/types';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { toBase64 } from './image';
import { draftFromText, MAX_IMPORT_TEXT, parseImportUrl, type ImportReply } from './text';
import { transcribeWithWhisper, type Transcriber } from './video';

const AUDIO_TYPES: readonly string[] = IMPORT_AUDIO_TYPES;

/** Browsers add codec parameters, such as `audio/webm;codecs=opus`; only the base type counts. */
function baseType(type: string): string {
  return (type.split(';')[0] ?? '').trim().toLowerCase();
}

export interface ImportAudioForm {
  readonly url: string;
  readonly audio: File;
}

/** Reads `audio` (m4a, mp4, webm, wav or mp3, up to 10 MB) and an optional `url`. Null when unusable. */
export function parseImportAudioForm(form: FormData): ImportAudioForm | null {
  const audio = form.get('audio');
  if (typeof audio === 'string' || audio === null) return null;
  if (
    !AUDIO_TYPES.includes(baseType(audio.type)) ||
    audio.size === 0 ||
    audio.size > MAX_IMPORT_AUDIO_BYTES
  ) {
    return null;
  }
  const url = parseImportUrl(form.get('url'));
  if (url === null) return null;
  return { url, audio };
}

export interface ImportAudioRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
  readonly transcribe?: Transcriber;
}

/** POST /import/audio: multipart `audio` + optional `url`. The recording is held in memory only. */
export function createImportAudioRoutes({
  fetcher,
  getProvider = selectProvider,
  transcribe = transcribeWithWhisper,
}: ImportAudioRouteDeps = {}) {
  const routes = new Hono<{ Bindings: GuardBindings & ChefEnv }>();

  routes.post('/audio', guestGuard('import', fetcher), async (c) => {
    // Refuse oversized uploads before reading them (a little slack for the form framing).
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_IMPORT_AUDIO_BYTES + 65536) return c.json({ error: 'invalid_request' }, 400);
    const form = await c.req.formData().catch(() => null);
    const request = form ? parseImportAudioForm(form) : null;
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    try {
      const base64 = toBase64(new Uint8Array(await request.audio.arrayBuffer()));
      const text = (await transcribe(c.env.AI, base64)).slice(0, MAX_IMPORT_TEXT);
      // Silent recording: nothing to read, so skip the model.
      if (!text) return c.json({ status: 'none', draft: null, missing: [] } satisfies ImportReply);
      return c.json(await draftFromText(getProvider(c.env), { url: request.url, text }));
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
