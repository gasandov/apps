import { MAX_IMPORT_AUDIO_BYTES } from '@apps/shared';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { ChefError, type ChefProvider, type ChefRequest } from '../chef/types';
import { createImportAudioRoutes } from './audio';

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
    createImportAudioRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
      transcribe: async (_ai, base64) => {
        audio.push(base64);
        if (transcript instanceof Error) throw transcript;
        return transcript;
      },
    }),
  );
  const post = (form: FormData, path = '/import/audio') =>
    app.request(
      path,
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

const clip = (size = 10, type = 'audio/mp4') => new File([new Uint8Array(size)], 'a.m4a', { type });

function formWith(file: File | string | null, url?: string) {
  const form = new FormData();
  if (file !== null) form.set('audio', file);
  if (url !== undefined) form.set('url', url);
  return form;
}

describe('POST /import/audio', () => {
  it('transcribes the recording and drafts from the transcript', async () => {
    const { post, seen, audio } = setup('mezcla la harina');
    const res = await post(formWith(clip()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'complete' });
    expect(audio).toHaveLength(1);
    expect(seen[0]?.messages[0]?.content).toContain('mezcla la harina');
  });

  it.each(['audio/mp4', 'audio/x-m4a', 'audio/webm;codecs=opus', 'audio/wav', 'audio/mpeg'])(
    'accepts %s',
    async (type) => {
      const { post } = setup('hola');
      expect((await post(formWith(clip(10, type)))).status).toBe(200);
    },
  );

  it.each([
    ['no audio', formWith(null)],
    ['audio sent as text', formWith('hola')],
    ['unsupported type', formWith(clip(10, 'audio/ogg'))],
    ['an empty file', formWith(clip(0))],
    ['a file over 10 MB', formWith(clip(MAX_IMPORT_AUDIO_BYTES + 1))],
    ['a non-http link', formWith(clip(), 'javascript:alert(1)')],
  ])('answers 400 for %s', async (_name, form) => {
    const { post, audio } = setup('hola');
    expect((await post(form)).status).toBe(400);
    expect(audio).toHaveLength(0);
  });

  it('accepts exactly 10 MB', async () => {
    const { post } = setup('hola');
    expect((await post(formWith(clip(MAX_IMPORT_AUDIO_BYTES)))).status).toBe(200);
  });

  it('answers none without calling the model when the recording is silent', async () => {
    const { post, seen } = setup('');
    const res = await post(formWith(clip()));
    expect(await res.json()).toEqual({ status: 'none', draft: null, missing: [] });
    expect(seen).toHaveLength(0);
  });

  it('answers 502 when transcription fails', async () => {
    const { post, seen } = setup(new ChefError('x'));
    expect((await post(formWith(clip()))).status).toBe(502);
    expect(seen).toHaveLength(0);
  });

  it('answers 429 when the daily limit is reached', async () => {
    const { post, audio } = setup('hola', [reply], -1);
    expect((await post(formWith(clip()))).status).toBe(429);
    expect(audio).toHaveLength(0);
  });
});

describe('POST /import/transcribe', () => {
  const path = '/import/transcribe';

  it('replies with the transcript only and never calls the model', async () => {
    const { post, seen } = setup('mezcla la harina');
    const res = await post(formWith(clip()), path);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'mezcla la harina' });
    expect(seen).toHaveLength(0);
  });

  it('is not counted against the daily limit, even when it is used up', async () => {
    const { post } = setup('hola', [reply], -1);
    expect((await post(formWith(clip()), path)).status).toBe(200);
    expect((await post(formWith(clip()))).status).toBe(429);
  });

  it('replies with an empty transcript for a silent recording', async () => {
    const { post } = setup('');
    expect(await (await post(formWith(clip()), path)).json()).toEqual({ text: '' });
  });

  it('rejects a bad type, an empty file and an oversized file', async () => {
    const { post } = setup('x');
    expect((await post(formWith(clip(10, 'video/mp4')), path)).status).toBe(400);
    expect((await post(formWith(clip(0)), path)).status).toBe(400);
    expect((await post(formWith(clip(MAX_IMPORT_AUDIO_BYTES + 1)), path)).status).toBe(400);
  });

  it('answers 502 when transcription fails', async () => {
    const { post } = setup(new ChefError('whisper down'));
    expect((await post(formWith(clip()), path)).status).toBe(502);
  });
});
