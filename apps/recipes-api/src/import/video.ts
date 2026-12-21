import { MAX_IMPORT_VIDEO_BYTES, IMPORT_VIDEO_TYPES } from '@apps/shared';
import { Hono } from 'hono';
import { generateJson } from '../chef/json';
import { selectProvider, type ChefEnv } from '../chef/select';
import { ChefError, type ChefProvider } from '../chef/types';
import type { AiBinding } from '../chef/workers-ai';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { toBase64 } from './image';
import {
  buildImportTextPrompt,
  IMPORT_TEXT_SYSTEM_PROMPT,
  MAX_IMPORT_TEXT,
  parseImportReply,
  parseImportUrl,
  type ImportReply,
} from './text';

/** Video cap chosen by the owner on 2026-12-20. */
export const MAX_VIDEO_BYTES = MAX_IMPORT_VIDEO_BYTES;
export const VIDEO_TYPES: readonly string[] = IMPORT_VIDEO_TYPES;
/** Whisper model chosen by the owner on 2026-12-20. */
export const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

/** Turns the audio track of a video into text. The video is only held in memory and never stored. */
export type Transcriber = (ai: AiBinding, base64: string) => Promise<string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export const transcribeWithWhisper: Transcriber = async (ai, base64) => {
  const result = await ai.run(WHISPER_MODEL, { audio: base64, language: 'es' });
  if (!isRecord(result) || typeof result.text !== 'string') {
    throw new ChefError('Whisper returned no text');
  }
  return result.text.trim();
};

export interface ImportVideoForm {
  readonly url: string;
  readonly caption: string;
  readonly video: File;
}

/** Reads `video` (mp4, mov or webm, up to 25 MB), an optional post `url` and an optional `caption`. Null when unusable. */
export function parseImportVideoForm(form: FormData): ImportVideoForm | null {
  const video = form.get('video');
  if (typeof video === 'string' || video === null) return null;
  if (!VIDEO_TYPES.includes(video.type) || video.size === 0 || video.size > MAX_VIDEO_BYTES) {
    return null;
  }
  const url = parseImportUrl(form.get('url'));
  if (url === null) return null;
  const caption = form.get('caption');
  if (caption !== null && typeof caption !== 'string') return null;
  return { url, video, caption: (caption ?? '').trim() };
}

/** Caption first, then what is said in the video, cut to the same limit as pasted text. */
export function joinCaptionAndTranscript(caption: string, transcript: string): string {
  const parts = [
    caption && `Pie de foto: ${caption}`,
    transcript && `Audio del video: ${transcript}`,
  ].filter(Boolean);
  return parts.join('\n\n').slice(0, MAX_IMPORT_TEXT);
}

export interface ImportVideoRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
  readonly transcribe?: Transcriber;
}

/** POST /import/video: multipart `video` + optional `url` + optional `caption`. Nothing is stored. */
export function createImportVideoRoutes({
  fetcher,
  getProvider = selectProvider,
  transcribe = transcribeWithWhisper,
}: ImportVideoRouteDeps = {}) {
  const routes = new Hono<{ Bindings: GuardBindings & ChefEnv }>();

  routes.post('/video', guestGuard('import', fetcher), async (c) => {
    // Refuse oversized uploads before reading them (a little slack for the form framing).
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_VIDEO_BYTES + 65536) return c.json({ error: 'invalid_request' }, 400);
    const form = await c.req.formData().catch(() => null);
    const request = form ? parseImportVideoForm(form) : null;
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    try {
      const base64 = toBase64(new Uint8Array(await request.video.arrayBuffer()));
      const transcript = await transcribe(c.env.AI, base64);
      const text = joinCaptionAndTranscript(request.caption, transcript);
      // Silent video and no caption: nothing to read, so skip the model.
      if (!text) return c.json({ status: 'none', draft: null, missing: [] } satisfies ImportReply);
      const reply = await generateJson(
        getProvider(c.env),
        {
          system: IMPORT_TEXT_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: buildImportTextPrompt({ url: request.url, text }) }],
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
