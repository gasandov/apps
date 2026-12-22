import { describe, expect, it } from 'vitest';
import {
  isErrorItem,
  isInstagramUrl,
  mapInstagramComments,
  mapInstagramPost,
} from './apify-instagram';

describe('isInstagramUrl', () => {
  it('accepts Instagram hosts only', () => {
    expect(isInstagramUrl('https://www.instagram.com/reel/abc/')).toBe(true);
    expect(isInstagramUrl('https://instagram.com/p/abc/')).toBe(true);
    expect(isInstagramUrl('https://notinstagram.com/p/abc/')).toBe(false);
    expect(isInstagramUrl('nope')).toBe(false);
  });
});

describe('mapInstagramPost', () => {
  it('reads the caption and the video link', () => {
    expect(
      mapInstagramPost({ caption: ' Hotcakes ', videoUrl: 'https://v.example/a.mp4' }),
    ).toEqual({
      caption: 'Hotcakes',
      videoUrl: 'https://v.example/a.mp4',
    });
  });

  it('gives no video link for photo and carousel posts', () => {
    expect(mapInstagramPost({ type: 'Sidecar', caption: 'Lentejas' })).toEqual({
      caption: 'Lentejas',
      videoUrl: null,
    });
    expect(mapInstagramPost(null)).toEqual({ caption: '', videoUrl: null });
  });
});

describe('isErrorItem', () => {
  it('spots the scraper error item for missing or private posts', () => {
    expect(isErrorItem({ error: 'not_found', errorDescription: 'Post does not exist' })).toBe(true);
    expect(isErrorItem({ caption: 'x' })).toBe(false);
  });
});

describe('mapInstagramComments', () => {
  it('lists the first comment, then the latest, without repeats, up to the limit', () => {
    const item = {
      firstComment: 'Primero',
      latestComments: [{ text: 'Primero' }, { text: 'Segundo' }, { text: '' }, { text: 'Tercero' }],
    };
    expect(mapInstagramComments(item, 5)).toEqual(['Primero', 'Segundo', 'Tercero']);
    expect(mapInstagramComments(item, 2)).toEqual(['Primero', 'Segundo']);
  });

  it('gives an empty list when the post has no comments', () => {
    expect(mapInstagramComments({}, 5)).toEqual([]);
  });
});
