import { describe, expect, it } from 'vitest';
import { createApifySource, mapComments, mapPost } from './apify';
import { SourceError } from './types';

const URL_FB = 'https://www.facebook.com/reel/4386393031583531';
const URL_IG = 'https://www.instagram.com/p/Dg3dgIXDoqa/';

const postItem = {
  message: { text: ' Atole de calabaza ' },
  short_form_video_context: {
    playback_video: {
      videoDeliveryLegacyFields: {
        browser_native_sd_url: 'https://video.example/sd.mp4',
        browser_native_hd_url: 'https://video.example/hd.mp4',
      },
    },
  },
};

function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return Response.json(body, { status });
  };
  return { fetcher, calls };
}

describe('mapPost', () => {
  it('reads the caption and prefers the HD video link', () => {
    expect(mapPost(postItem)).toEqual({
      caption: 'Atole de calabaza',
      videoUrl: 'https://video.example/hd.mp4',
    });
  });

  it('falls back to SD, and to null without a video', () => {
    const sdOnly = {
      short_form_video_context: {
        playback_video: {
          videoDeliveryLegacyFields: { browser_native_sd_url: 'https://video.example/sd.mp4' },
        },
      },
    };
    expect(mapPost(sdOnly).videoUrl).toBe('https://video.example/sd.mp4');
    expect(mapPost({ message: { text: 'Solo texto' } })).toEqual({
      caption: 'Solo texto',
      videoUrl: null,
    });
  });

  it('gives an empty post when fields are missing or odd', () => {
    expect(mapPost({})).toEqual({ caption: '', videoUrl: null });
    expect(mapPost('nope')).toEqual({ caption: '', videoUrl: null });
  });
});

describe('mapComments', () => {
  it('keeps non-empty texts up to the limit', () => {
    const items = [{ text: 'a' }, { text: '  ' }, { text: 'b' }, { id: 1 }, { text: 'c' }];
    expect(mapComments(items, 2)).toEqual(['a', 'b']);
  });
});

describe('createApifySource', () => {
  it('asks the posts scraper with the token, a spending cap and the link', async () => {
    const { fetcher, calls } = fakeFetch([postItem]);
    const post = await createApifySource({ APIFY_API_TOKEN: 'secret' }, fetcher).getPost(URL_FB);
    expect(post.caption).toBe('Atole de calabaza');
    const call = calls[0];
    expect(call?.url).toContain('apify~facebook-posts-scraper/run-sync-get-dataset-items');
    expect(call?.url).toContain('maxTotalChargeUsd=');
    expect(new Headers(call?.init?.headers).get('Authorization')).toBe('Bearer secret');
    expect(JSON.parse(String(call?.init?.body))).toEqual({
      startUrls: [{ url: URL_FB }],
      resultsLimit: 1,
    });
  });

  it('reads comments with the requested limit', async () => {
    const { fetcher, calls } = fakeFetch([{ text: 'Ingredientes: leche' }, { text: 'Gracias' }]);
    const comments = await createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getComments(
      URL_FB,
      5,
    );
    expect(comments).toEqual(['Ingredientes: leche', 'Gracias']);
    expect(JSON.parse(String(calls[0]?.init?.body)).resultsLimit).toBe(5);
  });

  it('reports not_found when the provider returns nothing', async () => {
    const { fetcher } = fakeFetch([]);
    await expect(
      createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getPost(URL_FB),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('returns no comments when there are none', async () => {
    const { fetcher } = fakeFetch([]);
    expect(
      await createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getComments(URL_FB, 5),
    ).toEqual([]);
  });

  it('reports unavailable on a provider error, a network failure or a missing token', async () => {
    const failing = fakeFetch({ error: 'x' }, 500).fetcher;
    const broken: typeof fetch = async () => {
      throw new TypeError('network');
    };
    for (const [env, fetcher] of [
      [{ APIFY_API_TOKEN: 't' }, failing],
      [{ APIFY_API_TOKEN: 't' }, broken],
      [{}, failing],
    ] as const) {
      const error = await createApifySource(env, fetcher)
        .getPost(URL_FB)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SourceError);
      expect(error).toMatchObject({ code: 'unavailable' });
    }
  });

  it('refuses links that are not from Facebook or Instagram without calling the provider', async () => {
    const { fetcher, calls } = fakeFetch([postItem]);
    await expect(
      createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getPost('https://example.com/post'),
    ).rejects.toMatchObject({ code: 'unsupported' });
    expect(calls).toHaveLength(0);
  });

  it('reads an Instagram post with the Instagram scraper', async () => {
    const { fetcher, calls } = fakeFetch([{ caption: 'Lentejas', type: 'Sidecar' }]);
    const post = await createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getPost(URL_IG);
    expect(post).toEqual({ caption: 'Lentejas', videoUrl: null });
    expect(calls[0]?.url).toContain('/apify~instagram-scraper/');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      directUrls: [URL_IG],
      resultsType: 'posts',
      resultsLimit: 1,
    });
  });

  it('takes Instagram comments from the same scraper, with no comments scraper', async () => {
    const { fetcher, calls } = fakeFetch([{ firstComment: 'Receta abajo', latestComments: [] }]);
    const comments = await createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getComments(
      URL_IG,
      5,
    );
    expect(comments).toEqual(['Receta abajo']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/apify~instagram-scraper/');
  });

  it('reports not_found for a missing or private Instagram post', async () => {
    for (const body of [[], [{ error: 'not_found', errorDescription: 'Post does not exist' }]]) {
      const { fetcher } = fakeFetch(body);
      await expect(
        createApifySource({ APIFY_API_TOKEN: 't' }, fetcher).getPost(URL_IG),
      ).rejects.toMatchObject({ code: 'not_found' });
    }
  });
});
