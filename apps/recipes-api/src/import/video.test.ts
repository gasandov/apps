import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { ChefProvider, ChefRequest } from '../chef/types';
import {
  createImportVideoRoutes,
  joinCaptionAndTranscript,
  MAX_VIDEO_BYTES,
  transcribeWithWhisper,
  WHISPER_MODEL,
} from './video';

const reply = JSON.stringify({
  found: true,
  title: 'Hotcakes',
  servings: 4,
  ingredients: [{ quantity: 1, unit: 'cup', name: 'harina', note: '' }],
  steps: ['Mezcla.'],
});

function setup(transcript: string | Error, replies: string[] = [reply], remaining = 2) {
  const seen: ChefRequest[] = [];
  const audio: string[] = [];
  const provider: ChefProvider = {
    name: 'fake',
    generate: async (request) => {
      seen.push(request);
      return replies[Math.min(seen.length - 1, replies.length - 1)] ?? '';
    },
  };
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () =>
        Response.json(
          remaining < 0 ? { allowed: false, remaining: 0 } : { allowed: true, remaining },
        ),
    }),
  };
  const app = new Hono();
  app.route(
    '/import',
    createImportVideoRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
      transcribe: async (_ai, base64) => {
        audio.push(base64);
        if (transcript instanceof Error) throw transcript;
        return transcript;
      },
    }),
  );
  const post = (form: FormData) =>
    app.request(
      '/import/video',
      {
        method: 'POST',
        headers: {
          'X-Device-Id': '123e4567-e89b-12d3-a456-426614174000',
          'X-Turnstile-Token': 't',
        },
        body: form,
      },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's', AI: {} },
    );
  return { post, seen, audio };
}

const mp4 = (size = 10, type = 'video/mp4') => new File([new Uint8Array(size)], 'a.mp4', { type });

function formWith(
  file: File | string | null,
  url: string | null = 'https://www.instagram.com/reel/abc/',
  caption?: string,
) {
  const form = new FormData();
  if (file !== null) form.set('video', file);
  if (url !== null) form.set('url', url);
  if (caption !== undefined) form.set('caption', caption);
  return form;
}

describe('POST /import/video', () => {
  it('transcribes the audio and drafts from transcript and caption', async () => {
    const { post, seen, audio } = setup('mezcla la harina');
    const res = await post(formWith(mp4(), undefined, 'Hotcakes fáciles'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'complete' });
    expect(audio).toHaveLength(1);
    const prompt = seen[0]?.messages[0]?.content ?? '';
    expect(prompt).toContain('Hotcakes fáciles');
    expect(prompt).toContain('mezcla la harina');
  });

  it.each([
    ['no video', formWith(null)],
    ['video sent as text', formWith('hola')],
    ['unsupported type', formWith(mp4(10, 'video/x-msvideo'))],
    ['an empty file', formWith(mp4(0))],
    ['a file over 25 MB', formWith(mp4(MAX_VIDEO_BYTES + 1))],
    ['bad link', formWith(mp4(), 'hola')],
    ['a non-http link', formWith(mp4(), 'javascript:alert(1)')],
  ])('answers 400 for %s', async (_name, form) => {
    const { post, audio } = setup('hola');
    expect((await post(form)).status).toBe(400);
    expect(audio).toHaveLength(0);
  });

  // Slow machines, such as GitHub's, need more than the usual 5 seconds for a file this big.
  it('accepts exactly 25 MB', { timeout: 30_000 }, async () => {
    const { post } = setup('hola');
    expect((await post(formWith(mp4(MAX_VIDEO_BYTES)))).status).toBe(200);
  });

  it('answers none without calling the model when the video is silent and has no caption', async () => {
    const { post, seen } = setup('');
    const res = await post(formWith(mp4()));
    expect(await res.json()).toEqual({ status: 'none', draft: null, missing: [] });
    expect(seen).toHaveLength(0);
  });

  it('still drafts from the caption when the video is silent', async () => {
    const { post, seen } = setup('', [reply]);
    await post(formWith(mp4(), undefined, 'Receta de hotcakes'));
    expect(seen).toHaveLength(1);
  });

  it('answers 502 when transcription fails', async () => {
    const { post, seen } = setup(new (await import('../chef/types')).ChefError('x'));
    expect((await post(formWith(mp4()))).status).toBe(502);
    expect(seen).toHaveLength(0);
  });

  it('answers 502 when the model keeps returning bad JSON', async () => {
    const { post } = setup('hola', ['no json']);
    expect((await post(formWith(mp4()))).status).toBe(502);
  });

  it('answers 429 when the daily limit is reached', async () => {
    const { post, audio } = setup('hola', [reply], -1);
    expect((await post(formWith(mp4()))).status).toBe(429);
    expect(audio).toHaveLength(0);
  });
});

describe('joinCaptionAndTranscript', () => {
  it('joins both and cuts to the text limit', () => {
    expect(joinCaptionAndTranscript('a', 'b')).toBe('Pie de foto: a\n\nAudio del video: b');
    expect(joinCaptionAndTranscript('', 'x'.repeat(9000))).toHaveLength(8000);
    expect(joinCaptionAndTranscript('', '')).toBe('');
  });
});

describe('transcribeWithWhisper', () => {
  it('sends base64 audio with the Spanish hint and returns trimmed text', async () => {
    const calls: { model: string; input: unknown }[] = [];
    const ai = {
      run: async (model: string, input: unknown) => {
        calls.push({ model, input });
        return { text: ' hola ' };
      },
    };
    expect(await transcribeWithWhisper(ai, 'AAA')).toBe('hola');
    expect(calls[0]).toEqual({ model: WHISPER_MODEL, input: { audio: 'AAA', language: 'es' } });
  });

  it('throws when Whisper returns no text', async () => {
    await expect(transcribeWithWhisper({ run: async () => ({}) }, 'AAA')).rejects.toThrow();
  });
});
