import { describe, expect, it } from 'vitest';
import type { ChefProvider } from '../chef/types';
import { findRecipe } from './pipeline';
import { SourceError, type PostSource } from './source/types';

const recipe = JSON.stringify({
  found: true,
  title: 'Hotcakes',
  servings: 4,
  ingredients: [{ quantity: 1, unit: 'cup', name: 'harina', note: '' }],
  steps: ['Mezcla.'],
});
const none = JSON.stringify({ found: false });
const titleOnly = JSON.stringify({ found: true, title: 'Atole de calabaza' });
const onlyIngredients = JSON.stringify({
  found: true,
  title: 'Atole',
  servings: 4,
  ingredients: [{ quantity: 1, unit: 'cup', name: 'masa', note: '' }],
});
const URL = 'https://www.facebook.com/reel/1';

function setup({
  replies,
  caption = 'Hotcakes ricos',
  videoUrl = 'https://cdn.example/v.mp4' as string | null,
  comments = ['Aquí la receta'] as string[] | Error,
  video = new Response(new Uint8Array([1, 2, 3])),
  transcript = 'hola',
}: {
  replies: string[];
  caption?: string;
  videoUrl?: string | null;
  comments?: string[] | Error;
  video?: Response | Error;
  transcript?: string;
}) {
  const prompts: string[] = [];
  const calls = { comments: 0, download: 0, transcribe: 0 };
  const provider: ChefProvider = {
    name: 'fake',
    generate: async (request) => {
      prompts.push(request.messages[0]?.content ?? '');
      return replies[prompts.length - 1] ?? none;
    },
  };
  const source: PostSource = {
    name: 'fake',
    getPost: async () => ({ caption, videoUrl }),
    getComments: async () => {
      calls.comments += 1;
      if (comments instanceof Error) throw comments;
      return comments;
    },
  };
  const run = () =>
    findRecipe(URL, {
      source,
      provider,
      ai: { run: async () => ({}) },
      transcribe: async () => {
        calls.transcribe += 1;
        return transcript;
      },
      fetcher: async () => {
        calls.download += 1;
        if (video instanceof Error) throw video;
        return video.clone();
      },
    });
  return { run, prompts, calls };
}

describe('findRecipe', () => {
  it('stops at the caption when it holds a recipe', async () => {
    const { run, calls } = setup({ replies: [recipe] });
    const result = await run();
    expect(result.step).toBe('caption');
    expect(result.reply.status).toBe('complete');
    expect(calls).toEqual({ comments: 0, download: 0, transcribe: 0 });
  });

  it('goes to the audio when the caption has none, and sends caption plus transcript', async () => {
    const { run, prompts, calls } = setup({ replies: [none, recipe] });
    const result = await run();
    expect(result.step).toBe('audio');
    expect(prompts[1]).toContain('Audio del video: hola');
    expect(prompts[1]).toContain('Hotcakes ricos');
    expect(calls.comments).toBe(0);
  });

  it('goes to the comments when caption and audio have none', async () => {
    const { run, prompts } = setup({ replies: [none, none, recipe] });
    const result = await run();
    expect(result.step).toBe('comments');
    expect(prompts[2]).toContain('Comentario 1: Aquí la receta');
  });

  it('does not stop on a title-only caption: it counts as nothing found and the comments are read', async () => {
    const { run, calls } = setup({
      caption: 'Atole de calabaza 🎃 (Pumpkin Spice Atole) 😋🇲🇽',
      replies: [titleOnly, none, recipe],
    });
    const result = await run();
    expect(result.step).toBe('comments');
    expect(result.reply.status).toBe('complete');
    expect(calls.comments).toBe(1);
  });

  it('keeps going after a partial draft and prefers a later complete one', async () => {
    const { run } = setup({ replies: [onlyIngredients, recipe] });
    const result = await run();
    expect(result.step).toBe('audio');
    expect(result.reply.status).toBe('complete');
  });

  it('returns the partial draft when no step finds a complete one', async () => {
    const { run } = setup({ replies: [onlyIngredients, none, none] });
    const result = await run();
    expect(result.step).toBe('caption');
    expect(result.reply.status).toBe('partial');
    expect(result.reply.missing).toContain('steps');
  });

  it('reports none when no step finds a recipe', async () => {
    const { run } = setup({ replies: [none, none, none] });
    expect(await run()).toEqual({
      reply: { status: 'none', draft: null, missing: [] },
      step: null,
    });
  });

  it('skips the model for an empty caption and goes on to the audio', async () => {
    const { run, prompts } = setup({ caption: '  ', replies: [recipe] });
    expect((await run()).step).toBe('audio');
    expect(prompts).toHaveLength(1);
  });

  it('skips the audio when there is no video, the download fails or the video is too big', async () => {
    for (const options of [
      { videoUrl: null },
      { video: new Error('network') },
      { video: new Response('x', { status: 404 }) },
      { video: new Response('x', { headers: { 'content-length': String(30 * 1024 * 1024) } }) },
    ]) {
      const { run, calls } = setup({ replies: [none, recipe], ...options });
      const result = await run();
      expect(result.step).toBe('comments');
      expect(calls.transcribe).toBe(0);
    }
  });

  it('skips the comment step when the video is silent and there are no comments', async () => {
    const { run, calls } = setup({ replies: [none], transcript: '', comments: [] });
    expect((await run()).step).toBeNull();
    expect(calls.comments).toBe(1);
  });

  it('treats a provider failure on comments as nothing found', async () => {
    const { run } = setup({
      replies: [none, none],
      comments: new SourceError('unavailable', 'down'),
    });
    expect((await run()).step).toBeNull();
  });

  it('lets a post that cannot be read fail with SourceError', async () => {
    const provider: ChefProvider = { name: 'fake', generate: async () => none };
    const source: PostSource = {
      name: 'fake',
      getPost: async () => {
        throw new SourceError('not_found', 'private');
      },
      getComments: async () => [],
    };
    await expect(
      findRecipe(URL, {
        source,
        provider,
        ai: { run: async () => ({}) },
        transcribe: async () => '',
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
